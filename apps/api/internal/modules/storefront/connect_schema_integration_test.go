package storefront_test

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"smartpos/api/internal/modules/organization"
	"smartpos/api/internal/modules/storefront"
)

const connectAttemptInsert = `INSERT INTO online_payment_attempts(organization_id,order_id,slug,amount_minor,expires_at,account_id,livemode,pay_by)
 SELECT doc.organization_id,doc.id,$3,(doc.estimated_total*100)::bigint,
  least(date_trunc('second',doc.expires_at),date_trunc('second',now()+interval '31 minutes')),$4::text,$5,
  CASE WHEN $4::text IS NULL THEN NULL ELSE date_trunc('second',now()+interval '15 minutes') END
 FROM online_orders doc WHERE doc.organization_id=$1 AND doc.id=$2`

// connectSchemaAcceptance checks the Stripe Connect schema rules against the
// official migrations. Every write runs in a transaction that is rolled back,
// so the shared order fixture stays unpaid for later cases.
func connectSchemaAcceptance(test *testing.T, ctx context.Context, organizations *organization.Service, owner, org string, shop storefront.Settings, foreignOrg string) {
	test.Helper()
	variant := seedSourceProduct(test, ctx, organizations, owner, org, shop.BranchID, shop.LocationID, shop.LocationID)
	items := []storefront.ItemInput{{VariantID: variant, Quantity: "1.000"}}
	service := &storefront.Service{Organization: organizations}
	quote, err := service.Quote(ctx, shop.Slug, storefront.QuoteInput{Items: items})
	if err != nil {
		test.Fatal(err)
	}
	input := storefront.OrderInput{Items: items, QuoteID: quote.ID, Fulfillment: "PICKUP", CustomerName: "Synthetic connect buyer", ContactPhone: "0800000000", AccessToken: strings.Repeat("c", 64)}
	order, err := createLegacyHoldFixture(ctx, organizations, owner, org, shop, "c5900000-0000-4000-8000-000000000001", input, quote)
	if err != nil {
		test.Fatal(err)
	}
	scoped := func(test *testing.T, run func(pgx.Tx)) {
		test.Helper()
		tx, _, problem := organizations.Authorized(ctx, owner, org, "storefront.manage")
		if problem != nil {
			test.Fatal(problem)
		}
		defer tx.Rollback(ctx)
		run(tx)
	}
	must := func(test *testing.T, tx pgx.Tx, statement string, arguments ...any) {
		test.Helper()
		if _, problem := tx.Exec(ctx, statement, arguments...); problem != nil {
			test.Fatalf("statement failed: %s", pgCode(problem))
		}
	}
	reject := func(test *testing.T, tx pgx.Tx, statement string, arguments ...any) {
		test.Helper()
		if _, problem := tx.Exec(ctx, "SAVEPOINT connect_reject"); problem != nil {
			test.Fatal(problem)
		}
		_, problem := tx.Exec(ctx, statement, arguments...)
		var pgError *pgconn.PgError
		if !errors.As(problem, &pgError) || pgError.Code != "23514" {
			test.Fatalf("expected guard rejection 23514, got %v", problem)
		}
		if _, problem = tx.Exec(ctx, "ROLLBACK TO SAVEPOINT connect_reject"); problem != nil {
			test.Fatal(problem)
		}
	}
	// denied accepts either the runtime grant (42501) or the append-only guard (23514).
	denied := func(test *testing.T, tx pgx.Tx, statement string, arguments ...any) {
		test.Helper()
		if _, problem := tx.Exec(ctx, "SAVEPOINT connect_denied"); problem != nil {
			test.Fatal(problem)
		}
		_, problem := tx.Exec(ctx, statement, arguments...)
		var pgError *pgconn.PgError
		if !errors.As(problem, &pgError) || (pgError.Code != "23514" && pgError.Code != "42501") {
			test.Fatalf("expected write to be denied, got %v", problem)
		}
		if _, problem = tx.Exec(ctx, "ROLLBACK TO SAVEPOINT connect_denied"); problem != nil {
			test.Fatal(problem)
		}
	}
	update := func(set string) string {
		return "UPDATE online_payment_attempts SET " + set + ",revision=revision+1 WHERE organization_id=$1 AND order_id=$2"
	}

	connected := func(test *testing.T, tx pgx.Tx) {
		test.Helper()
		must(test, tx, "INSERT INTO restaurant_payment_accounts(organization_id,account_id,livemode,charges_enabled,payouts_enabled,details_submitted,promptpay_status) VALUES($1,'acct_frozen',false,true,true,true,'active')", org)
	}

	test.Run("account binding is validated frozen and tenant scoped", func(test *testing.T) {
		scoped(test, func(tx pgx.Tx) {
			reject(test, tx, "INSERT INTO restaurant_payment_accounts(organization_id,account_id,livemode) VALUES($1,'bad',false)", org)
			must(test, tx, "INSERT INTO restaurant_payment_accounts(organization_id,account_id,livemode) VALUES($1,'acct_schema1',false)", org)
			reject(test, tx, "UPDATE restaurant_payment_accounts SET account_id='acct_schema2' WHERE organization_id=$1", org)
			reject(test, tx, "UPDATE restaurant_payment_accounts SET livemode=true WHERE organization_id=$1", org)
			must(test, tx, "UPDATE restaurant_payment_accounts SET disconnected_at=now() WHERE organization_id=$1", org)
			reject(test, tx, "UPDATE restaurant_payment_accounts SET disconnected_at=NULL WHERE organization_id=$1", org)
			must(test, tx, "INSERT INTO restaurant_payment_accounts(organization_id,account_id,livemode) VALUES($1,'acct_schemalive',true)", org)
			var resolved *string
			if problem := tx.QueryRow(ctx, "SELECT restaurant_payment_account_resolve('acct_schema1',false)::text").Scan(&resolved); problem != nil || resolved == nil || *resolved != org {
				test.Fatalf("resolve by account and mode: %v %v", resolved, problem)
			}
			if problem := tx.QueryRow(ctx, "SELECT restaurant_payment_account_resolve('acct_schema1',true)::text").Scan(&resolved); problem != nil || resolved != nil {
				test.Fatalf("resolve ignored mode: %v %v", resolved, problem)
			}
			must(test, tx, "SELECT set_config('app.organization_id',$1,true)", foreignOrg)
			var visible int
			if problem := tx.QueryRow(ctx, "SELECT count(*) FROM restaurant_payment_accounts").Scan(&visible); problem != nil || visible != 0 {
				test.Fatalf("foreign tenant saw payment accounts: %d %v", visible, problem)
			}
		})
	})

	test.Run("live attempts require a connected account", func(test *testing.T) {
		scoped(test, func(tx pgx.Tx) {
			reject(test, tx, connectAttemptInsert, org, order.ID, shop.Slug, nil, true)
		})
	})

	test.Run("connected attempt binding and mode are frozen", func(test *testing.T) {
		scoped(test, func(tx pgx.Tx) {
			connected(test, tx)
			must(test, tx, connectAttemptInsert, org, order.ID, shop.Slug, "acct_frozen", false)
			reject(test, tx, update("account_id='acct_other'"), org, order.ID)
			reject(test, tx, update("pay_by=pay_by+interval '1 minute'"), org, order.ID)
			reject(test, tx, update("session_id='cs_live_wrongmode',state='OPEN'"), org, order.ID)
			reject(test, tx, update("state='CHECKING'"), org, order.ID)
		})
	})

	test.Run("checking requires a bound session and only ends with evidence", func(test *testing.T) {
		scoped(test, func(tx pgx.Tx) {
			connected(test, tx)
			must(test, tx, connectAttemptInsert, org, order.ID, shop.Slug, "acct_frozen", false)
			must(test, tx, update("session_id='cs_test_schema',state='OPEN'"), org, order.ID)
			must(test, tx, update("state='CHECKING'"), org, order.ID)
			reject(test, tx, update("state='OPEN'"), org, order.ID)
			reject(test, tx, update("state='PAID',payment_intent='pi_schema',provider_paid_at=now()"), org, order.ID)
			reject(test, tx, update("state='EXPIRED'"), org, order.ID)
		})
	})

	test.Run("provider paid time only accompanies verified payment", func(test *testing.T) {
		scoped(test, func(tx pgx.Tx) {
			connected(test, tx)
			must(test, tx, connectAttemptInsert, org, order.ID, shop.Slug, "acct_frozen", false)
			reject(test, tx, update("provider_paid_at=now()"), org, order.ID)
			must(test, tx, update("session_id='cs_test_paidtime',state='OPEN'"), org, order.ID)
			reject(test, tx, update("provider_paid_at=now()"), org, order.ID)
		})
	})

	test.Run("legacy unconnected restaurants keep platform test attempts", func(test *testing.T) {
		scoped(test, func(tx pgx.Tx) {
			must(test, tx, connectAttemptInsert, org, order.ID, shop.Slug, nil, false)
			reject(test, tx, update("state='CHECKING'"), org, order.ID)
		})
	})

	test.Run("connected restaurants cannot take platform account attempts", func(test *testing.T) {
		scoped(test, func(tx pgx.Tx) {
			must(test, tx, "INSERT INTO restaurant_payment_accounts(organization_id,account_id,livemode) VALUES($1,'acct_connected',false)", org)
			reject(test, tx, connectAttemptInsert, org, order.ID, shop.Slug, nil, false)
			reject(test, tx, connectAttemptInsert, org, order.ID, shop.Slug, "acct_someoneelse", false)
		})
	})

	test.Run("session never created is terminal with evidence and releases the hold", func(test *testing.T) {
		scoped(test, func(tx pgx.Tx) {
			connected(test, tx)
			must(test, tx, connectAttemptInsert, org, order.ID, shop.Slug, "acct_frozen", false)
			reject(test, tx, update("state='NOT_CREATED'"), org, order.ID)
			must(test, tx, "INSERT INTO online_payment_reviews(organization_id,order_id,kind,detail) VALUES($1,$2,'SESSION_NOT_CREATED','dispatch never sent')", org, order.ID)
			must(test, tx, update("state='NOT_CREATED'"), org, order.ID)
			var released bool
			if problem := tx.QueryRow(ctx, "SELECT stock_hold_released FROM online_payment_attempts WHERE organization_id=$1 AND order_id=$2", org, order.ID).Scan(&released); problem != nil || !released {
				test.Fatalf("NOT_CREATED must release the hold: %v %v", released, problem)
			}
			reject(test, tx, update("state='REQUESTED'"), org, order.ID)
			var live bool
			if problem := tx.QueryRow(ctx, "SELECT storefront_order_live($1,$2)", org, order.ID).Scan(&live); problem != nil || live != (order.ExpiresAt.After(time.Now())) {
				test.Fatalf("released NOT_CREATED hold must not keep an expired order live: %v %v", live, problem)
			}
		})
	})

	test.Run("payment reviews are append only and tenant scoped", func(test *testing.T) {
		scoped(test, func(tx pgx.Tx) {
			connected(test, tx)
			must(test, tx, connectAttemptInsert, org, order.ID, shop.Slug, "acct_frozen", false)
			must(test, tx, "INSERT INTO online_payment_reviews(organization_id,order_id,kind,detail) VALUES($1,$2,'PAID_AFTER_RELEASE','synthetic')", org, order.ID)
			denied(test, tx, "UPDATE online_payment_reviews SET detail='changed' WHERE organization_id=$1", org)
			reject(test, tx, "INSERT INTO online_payment_reviews(organization_id,order_id,kind,detail) VALUES($1,$2,'UNKNOWN_KIND','synthetic')", org, order.ID)
		})
	})

	test.Run("due discovery returns only due connected attempts without tenant context", func(test *testing.T) {
		scoped(test, func(tx pgx.Tx) {
			connected(test, tx)
			must(test, tx, connectAttemptInsert, org, order.ID, shop.Slug, "acct_frozen", false)
			must(test, tx, update("session_id='cs_test_due',state='OPEN',next_check_at=now()-interval '1 second'"), org, order.ID)
			must(test, tx, "SELECT set_config('app.organization_id','',true)")
			count := func(live bool) int {
				var found int
				if problem := tx.QueryRow(ctx, "SELECT count(*) FROM online_payment_due(50,$3) due WHERE due.organization_id=$1 AND due.order_id=$2", org, order.ID, live).Scan(&found); problem != nil {
					test.Fatal(problem)
				}
				return found
			}
			if count(false) != 1 || count(true) != 0 {
				test.Fatal("due discovery must find the due test-mode attempt only in test mode")
			}
		})
	})

	test.Run("dispatch accepts the connected 31 minute provider window", func(test *testing.T) {
		scoped(test, func(tx pgx.Tx) {
			connected(test, tx)
			must(test, tx, connectAttemptInsert, org, order.ID, shop.Slug, "acct_frozen", false)
			must(test, tx, "INSERT INTO online_payment_dispatches(organization_id,order_id,request_fingerprint) VALUES($1,$2,repeat('a',64))", org, order.ID)
		})
	})
}

func pgCode(err error) string {
	var pgError *pgconn.PgError
	if errors.As(err, &pgError) {
		return pgError.Code + " " + pgError.Message
	}
	return strings.SplitN(err.Error(), "\n", 2)[0]
}
