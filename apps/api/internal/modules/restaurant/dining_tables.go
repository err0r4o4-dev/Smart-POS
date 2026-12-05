package restaurant

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	"smartpos/api/internal/modules/organization"
)

type DiningTable struct {
	Code     string    `json:"code"`
	Name     string    `json:"name"`
	Seats    int       `json:"seats"`
	Revision time.Time `json:"revision"`
}

type DiningTableInput struct {
	Code     string     `json:"code"`
	Name     string     `json:"name"`
	Seats    int        `json:"seats"`
	Revision *time.Time `json:"revision,omitempty"`
	RotateQR bool       `json:"rotate_qr,omitempty"`
}

type SavedDiningTable struct {
	Table    DiningTable         `json:"table"`
	IssuedQR *IssuedTableQRToken `json:"issued_qr,omitempty"`
}

func (service *Service) beginDiningTables(ctx context.Context, user, org string) (*organization.Authorization, bool, error) {
	auth, err := service.beginOrganizationSetup(ctx, user, org)
	if err != nil {
		return nil, false, err
	}
	if auth.Actor.Role != "OWNER" {
		auth.Tx.Rollback(ctx)
		return nil, false, organization.ErrDenied
	}
	var complete, enabled bool
	err = auth.Tx.QueryRow(ctx, `SELECT completed_at IS NOT NULL,table_qr_enabled
		FROM restaurant_profiles WHERE organization_id=$1`, org).Scan(&complete, &enabled)
	if errors.Is(err, pgx.ErrNoRows) || (err == nil && !complete) {
		err = ErrConflict
	}
	if err == nil {
		err = auth.Recheck(ctx)
	}
	if err != nil {
		auth.Tx.Rollback(ctx)
		return nil, false, dbError(err)
	}
	return auth, enabled, nil
}

func (service *Service) DiningTables(ctx context.Context, user, org string) ([]DiningTable, error) {
	auth, _, err := service.beginDiningTables(ctx, user, org)
	if err != nil {
		return nil, err
	}
	defer auth.Tx.Rollback(ctx)
	rows, err := auth.Tx.Query(ctx, `SELECT code,name,seats,updated_at AS revision
		FROM restaurant_dining_tables WHERE organization_id=$1 AND status='ACTIVE'
		ORDER BY CASE WHEN code ~ '^TABLE_[0-9]{1,9}$' THEN 0 ELSE 1 END,
		CASE WHEN code ~ '^TABLE_[0-9]{1,9}$' THEN substring(code FROM '^TABLE_([0-9]+)$')::bigint END,
		code`, org)
	if err != nil {
		return nil, dbError(err)
	}
	tables, err := pgx.CollectRows(rows, pgx.RowToStructByName[DiningTable])
	if err != nil {
		return nil, dbError(err)
	}
	if err = auth.Recheck(ctx); err != nil {
		return nil, err
	}
	return tables, nil
}

func validateDiningTableInput(input *DiningTableInput) error {
	input.Code = strings.ToUpper(strings.TrimSpace(input.Code))
	input.Name = strings.TrimSpace(input.Name)
	if input.Seats == 0 {
		input.Seats = 2
	}
	if (input.Code != "" && !codePattern.MatchString(input.Code)) || (input.Revision != nil && input.Code == "") ||
		input.Name == "" || utf8.RuneCountInString(input.Name) > 100 ||
		input.Seats < 1 || input.Seats > 100 || (input.RotateQR && input.Revision == nil) {
		return ErrInput
	}
	return nil
}


type DeleteDiningTableInput struct {
	Code     string     `json:"code"`
	Revision *time.Time `json:"revision"`
}

func (service *Service) DeleteDiningTable(ctx context.Context, user, org string, input DeleteDiningTableInput) error {
	input.Code = strings.ToUpper(strings.TrimSpace(input.Code))
	if input.Code == "" || !codePattern.MatchString(input.Code) || input.Revision == nil {
		return ErrInput
	}
	auth, _, err := service.beginDiningTables(ctx, user, org)
	if err != nil {
		return err
	}
	tx := auth.Tx
	defer tx.Rollback(ctx)
	
	var id string
	err = tx.QueryRow(ctx, `UPDATE restaurant_dining_tables SET status='INACTIVE',
		updated_by=$3,updated_at=GREATEST(clock_timestamp(),updated_at+interval '1 microsecond')
		WHERE organization_id=$1 AND code=$2 AND status='ACTIVE' AND updated_at=$4
		RETURNING id::text`, org, input.Code, user, *input.Revision).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrConflict
	}
	if err != nil {
		return dbError(err)
	}
	
	if err = auth.Recheck(ctx); err != nil {
		return err
	}
	
	// End active sessions for deleted table
	if err = endChangedTableSessions(ctx, tx, org, true, []string{id}); err != nil {
		return err
	}
	
	if err = auth.Recheck(ctx); err != nil {
		return err
	}
	
	return tx.Commit(ctx)
}
func (service *Service) SaveDiningTable(ctx context.Context, user, org string, input DiningTableInput) (SavedDiningTable, error) {
	if err := validateDiningTableInput(&input); err != nil {
		return SavedDiningTable{}, err
	}
	auth, qrEnabled, err := service.beginDiningTables(ctx, user, org)
	if err != nil {
		return SavedDiningTable{}, err
	}
	tx := auth.Tx
	defer tx.Rollback(ctx)
	var result SavedDiningTable
	var id, token, hash string
	issue := input.Revision == nil || input.RotateQR
	if issue {
		token, hash, err = newToken()
		if err != nil {
			return SavedDiningTable{}, err
		}
	}
	if input.Revision == nil {
		if input.Code == "" {
			var locked int
			if err = tx.QueryRow(ctx, "SELECT 1 FROM restaurant_profiles WHERE organization_id=$1 FOR UPDATE", org).Scan(&locked); err != nil {
				return SavedDiningTable{}, dbError(err)
			}
			var nextNum int64
			if err = tx.QueryRow(ctx, `SELECT COALESCE(MAX(substring(code FROM '^TABLE_([0-9]+)$')::bigint), 0) + 1
				FROM restaurant_dining_tables WHERE organization_id=$1 AND code ~ '^TABLE_[0-9]{1,9}$'`, org).Scan(&nextNum); err != nil {
				return SavedDiningTable{}, dbError(err)
			}
			input.Code = fmt.Sprintf("TABLE_%d", nextNum)
		}
		var zone string
		if err = tx.QueryRow(ctx, `SELECT id::text FROM restaurant_dining_zones
			WHERE organization_id=$1 AND status='ACTIVE' ORDER BY code LIMIT 1`, org).Scan(&zone); errors.Is(err, pgx.ErrNoRows) {
			err = tx.QueryRow(ctx, `INSERT INTO restaurant_dining_zones(organization_id,code,name,created_by,updated_by)
				VALUES($1,'MAIN','Main',$2,$2)
				ON CONFLICT(organization_id,code) DO UPDATE SET status='ACTIVE',updated_at=clock_timestamp(),updated_by=$2
				RETURNING id::text`, org, user).Scan(&zone)
		}
		if err != nil {
			return SavedDiningTable{}, dbError(err)
		}
		if err = auth.Recheck(ctx); err != nil {
			return SavedDiningTable{}, err
		}
		err = tx.QueryRow(ctx, `INSERT INTO restaurant_dining_tables(organization_id,zone_id,code,name,seats,qr_token_hash,created_by,updated_by)
			VALUES($1,$2,$3,$4,$5,$6,$7,$7) RETURNING id::text,code,name,seats,updated_at`,
			org, zone, input.Code, input.Name, input.Seats, hash, user).
			Scan(&id, &result.Table.Code, &result.Table.Name, &result.Table.Seats, &result.Table.Revision)
	} else {
		err = tx.QueryRow(ctx, `UPDATE restaurant_dining_tables SET name=$3,seats=$4,
			qr_token_hash=COALESCE(NULLIF($5,''),qr_token_hash),updated_by=$6,
			updated_at=GREATEST(clock_timestamp(),updated_at+interval '1 microsecond')
			WHERE organization_id=$1 AND code=$2 AND status='ACTIVE' AND updated_at=$7
			RETURNING id::text,code,name,seats,updated_at`,
			org, input.Code, input.Name, input.Seats, hash, user, *input.Revision).
			Scan(&id, &result.Table.Code, &result.Table.Name, &result.Table.Seats, &result.Table.Revision)
		if errors.Is(err, pgx.ErrNoRows) {
			err = ErrConflict
		}
	}
	if err != nil {
		return SavedDiningTable{}, dbError(err)
	}
	if issue {
		if err = auth.Recheck(ctx); err != nil {
			return SavedDiningTable{}, err
		}
		if !qrEnabled {
			// Never make previously disabled QR signs valid again when enabling scans.
			if err = endChangedTableSessions(ctx, tx, org, false, nil); err != nil {
				return SavedDiningTable{}, err
			}
			if err = auth.Recheck(ctx); err != nil {
				return SavedDiningTable{}, err
			}
			if _, err = tx.Exec(ctx, `UPDATE restaurant_dining_tables SET
				qr_token_hash=encode(sha256(convert_to(gen_random_uuid()::text || gen_random_uuid()::text,'UTF8')),'hex'),
				updated_at=GREATEST(clock_timestamp(),updated_at+interval '1 microsecond'),updated_by=$3
				WHERE organization_id=$1 AND id<>$2`, org, id, user); err != nil {
				return SavedDiningTable{}, dbError(err)
			}
			if err = auth.Recheck(ctx); err != nil {
				return SavedDiningTable{}, err
			}
			if _, err = tx.Exec(ctx, "UPDATE restaurant_profiles SET table_qr_enabled=true WHERE organization_id=$1", org); err != nil {
				return SavedDiningTable{}, dbError(err)
			}
		} else if input.RotateQR {
			if err = endChangedTableSessions(ctx, tx, org, true, []string{id}); err != nil {
				return SavedDiningTable{}, err
			}
		}
		result.IssuedQR = &IssuedTableQRToken{TableID: id, Code: input.Code, QRToken: token}
	}
	if err = auth.Recheck(ctx); err != nil {
		return SavedDiningTable{}, err
	}
	event := "RESTAURANT_DINING_TABLE_SAVED"
	if input.RotateQR {
		event = "RESTAURANT_DINING_TABLE_QR_ROTATED"
	}
	if err = organization.RecordAudit(ctx, tx, org, user, event, id); err != nil {
		return SavedDiningTable{}, dbError(err)
	}
	if err = auth.Recheck(ctx); err != nil {
		return SavedDiningTable{}, err
	}
	if err = tx.Commit(ctx); err != nil {
		return SavedDiningTable{}, dbError(err)
	}
	return result, nil
}
