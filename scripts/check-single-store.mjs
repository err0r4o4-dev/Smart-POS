import { execFileSync, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { setTimeout } from 'node:timers/promises';
import { assertIntegrationTestsRan } from './single-store-test-output.mjs';
import { verifyPickupRecovery } from './pickup-recovery-check.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const apiRoot = fileURLToPath(new URL('../apps/api/', import.meta.url));
const migrations = fileURLToPath(
  new URL('../database/migrations/', import.meta.url),
);
const task = 'single-store';
const suffix = randomBytes(6).toString('hex');
const name = `smartpos-single-store-check-${suffix}`;
const password = randomBytes(32).toString('hex');
const database = 'smartpos_single_store_acceptance';
const upgradeDatabase = 'smartpos_single_store_upgrade';
const port = 15514;
let networkID = '';
let containerID = '';

const redact = (value) =>
  String(value ?? '').replaceAll(password, '[redacted-fixture-password]');
function run(program, args, options = {}) {
  try {
    return execFileSync(program, args, {
      cwd: root,
      encoding: 'utf8',
      timeout: 120_000,
      stdio: ['ignore', 'pipe', 'pipe'],
      ...options,
    }).trim();
  } catch (error) {
    throw new Error(
      redact(
        `${program} failed (${error.code ?? error.signal ?? error.status ?? 'unknown'}): ${error.stderr ?? ''}\n${error.stdout ?? ''}`,
      ),
    );
  }
}
async function assertFreeLoopbackPort() {
  const probe = createServer();
  await new Promise((resolve, reject) => {
    probe.once('error', () =>
      reject(
        new Error(
          'Port 15514 is in use; refusing to reuse any existing database.',
        ),
      ),
    );
    probe.listen(port, '127.0.0.1', resolve);
  });
  await new Promise((resolve, reject) =>
    probe.close((error) => (error ? reject(error) : resolve())),
  );
}
function ownsContainer() {
  return (
    /^[a-f0-9]{64}$/.test(containerID) &&
    run('docker', [
      'inspect',
      '--format',
      '{{index .Config.Labels "smartpos.task"}}',
      containerID,
    ]) === task &&
    run('docker', [
      'inspect',
      '--format',
      '{{index .Config.Labels "smartpos.task-instance"}}',
      containerID,
    ]) === suffix
  );
}
function ownsNetwork() {
  return (
    /^[a-f0-9]{64}$/.test(networkID) &&
    run('docker', [
      'network',
      'inspect',
      '--format',
      '{{index .Labels "smartpos.task"}}',
      networkID,
    ]) === task &&
    run('docker', [
      'network',
      'inspect',
      '--format',
      '{{index .Labels "smartpos.task-instance"}}',
      networkID,
    ]) === suffix
  );
}

try {
  await assertFreeLoopbackPort();
  for (const image of ['postgres:17-alpine', 'migrate/migrate:v4.18.3'])
    run('docker', ['image', 'inspect', '--format', '{{.Id}}', image]);
  networkID = run('docker', [
    'network',
    'create',
    '--label',
    `smartpos.task=${task}`,
    '--label',
    `smartpos.task-instance=${suffix}`,
    name,
  ]);
  if (!/^[a-f0-9]{64}$/.test(networkID))
    throw new Error('Unexpected task network identity.');
  containerID = run('docker', [
    'run',
    '--detach',
    '--rm',
    '--pull',
    'never',
    '--name',
    `${name}-db`,
    '--label',
    `smartpos.task=${task}`,
    '--label',
    `smartpos.task-instance=${suffix}`,
    '--network',
    name,
    '--tmpfs',
    '/var/lib/postgresql/data',
    '--publish',
    `127.0.0.1:${port}:5432`,
    '--env',
    'POSTGRES_USER=smartpos_dev',
    '--env',
    `POSTGRES_DB=${database}`,
    '--env',
    `POSTGRES_PASSWORD=${password}`,
    'postgres:17-alpine',
  ]);
  if (!ownsContainer())
    throw new Error('Unexpected task database identity; refusing to continue.');
  let ready = false;
  for (let attempt = 0; attempt < 50; attempt++) {
    try {
      run('docker', [
        'exec',
        containerID,
        'pg_isready',
        '-U',
        'smartpos_dev',
        '-d',
        database,
      ]);
      ready = true;
      break;
    } catch {
      await setTimeout(200);
    }
  }
  if (!ready) throw new Error('Ephemeral PostgreSQL did not become ready.');
  const migrationArgs = (target, ...command) => [
    'run',
    '--rm',
    '--pull',
    'never',
    '--network',
    name,
    '--mount',
    `type=bind,source=${migrations},target=/migrations,readonly`,
    'migrate/migrate:v4.18.3',
    '-path',
    '/migrations',
    '-database',
    `postgres://smartpos_dev:${password}@${name}-db:5432/${target}?sslmode=disable`,
    ...command,
  ];
  const sql = (target, statement) =>
    run(
      'docker',
      [
        'exec',
        '-i',
        containerID,
        'psql',
        '-X',
        '-q',
        '-A',
        '-t',
        '-U',
        'smartpos_dev',
        '-d',
        target,
        '-v',
        'ON_ERROR_STOP=1',
        '-v',
        'VERBOSITY=verbose',
      ],
      { input: statement, stdio: ['pipe', 'pipe', 'pipe'] },
    );
  run('docker', migrationArgs(database, 'up', '27'));
  if (sql(database, 'SELECT version,dirty FROM schema_migrations') !== '27|f')
    throw new Error(
      'Expected clean migration version 27 before upgrade acceptance.',
    );
  // Clone only this invocation's fresh version 27 database, inside its tmpfs container.
  sql('postgres', `CREATE DATABASE ${upgradeDatabase} TEMPLATE ${database}`);
  sql(
    upgradeDatabase,
    `
BEGIN;
INSERT INTO users(id,email,email_normalized,password_hash,display_name) VALUES
 ('28000000-0000-4000-8000-000000000001','upgrade-fixture@example.test','upgrade-fixture@example.test','$argon2id$fixture','Upgrade fixture');
INSERT INTO organizations(id,name,code) VALUES ('28000000-0000-4000-8000-000000000010','Upgrade fixture','UPGRADE28');
INSERT INTO organization_memberships(organization_id,user_id,role) VALUES ('28000000-0000-4000-8000-000000000010','28000000-0000-4000-8000-000000000001','OWNER');
INSERT INTO branches(id,organization_id,code,name) VALUES ('28000000-0000-4000-8000-000000000011','28000000-0000-4000-8000-000000000010','MAIN','Main');
SELECT set_config('app.organization_id','28000000-0000-4000-8000-000000000010',true);
SELECT set_config('app.user_id','28000000-0000-4000-8000-000000000001',true);
INSERT INTO units(id,organization_id,code,name,unit_type) VALUES ('28000000-0000-4000-8000-000000000012','28000000-0000-4000-8000-000000000010','PCS','Pieces','COUNT');
INSERT INTO products(id,organization_id,name,created_by,updated_by) VALUES ('28000000-0000-4000-8000-000000000013','28000000-0000-4000-8000-000000000010','Fixture','28000000-0000-4000-8000-000000000001','28000000-0000-4000-8000-000000000001');
INSERT INTO product_variants(id,organization_id,product_id,sku,name,unit_id,cost_price,selling_price,currency) VALUES ('28000000-0000-4000-8000-000000000014','28000000-0000-4000-8000-000000000010','28000000-0000-4000-8000-000000000013','UPGRADE','Fixture','28000000-0000-4000-8000-000000000012',1,2,'THB');
INSERT INTO stock_locations(id,organization_id,branch_id,code,name,type,created_by,updated_by) VALUES ('28000000-0000-4000-8000-000000000015','28000000-0000-4000-8000-000000000010','28000000-0000-4000-8000-000000000011','MAIN','Main','SALES_FLOOR','28000000-0000-4000-8000-000000000001','28000000-0000-4000-8000-000000000001');
INSERT INTO pos_terminals(id,organization_id,branch_id,stock_location_id,code,name) VALUES ('28000000-0000-4000-8000-000000000016','28000000-0000-4000-8000-000000000010','28000000-0000-4000-8000-000000000011','28000000-0000-4000-8000-000000000015','MAIN','Main');
INSERT INTO storefronts(organization_id,slug,name,terminal_id) VALUES ('28000000-0000-4000-8000-000000000010','upgrade-fixture','Upgrade fixture','28000000-0000-4000-8000-000000000016');
INSERT INTO inventory_operations(id,organization_id,actor_id,operation,idempotency_key,fingerprint) VALUES ('28000000-0000-4000-8000-000000000017','28000000-0000-4000-8000-000000000010','28000000-0000-4000-8000-000000000001','SQL','28000000-0000-4000-8000-000000000017',repeat('a',64));
INSERT INTO stock_movements(organization_id,branch_id,location_id,variant_id,movement_type,quantity_delta,operation_id,reason_code,performed_by) VALUES ('28000000-0000-4000-8000-000000000010','28000000-0000-4000-8000-000000000011','28000000-0000-4000-8000-000000000015','28000000-0000-4000-8000-000000000014','OPENING_BALANCE',10,'28000000-0000-4000-8000-000000000017','INITIAL','28000000-0000-4000-8000-000000000001');
INSERT INTO online_orders(id,organization_id,branch_id,terminal_id,stock_location_id,status,customer_name,contact_phone,store_name,estimated_total,access_hash,request_fingerprint) VALUES
 ('28000000-0000-4000-8000-000000000020','28000000-0000-4000-8000-000000000010','28000000-0000-4000-8000-000000000011','28000000-0000-4000-8000-000000000016','28000000-0000-4000-8000-000000000015','PENDING','Live fixture','000','Fixture',2,repeat('a',64),repeat('b',64)),
 ('28000000-0000-4000-8000-000000000021','28000000-0000-4000-8000-000000000010','28000000-0000-4000-8000-000000000011','28000000-0000-4000-8000-000000000016','28000000-0000-4000-8000-000000000015','CANCELLED','Historical fixture','000','Fixture',2,repeat('c',64),repeat('d',64));
INSERT INTO online_order_items(organization_id,order_id,variant_id,product_name,variant_name,sku,unit,quantity,unit_price,line_total)
 SELECT organization_id,id,'28000000-0000-4000-8000-000000000014','Fixture','Fixture','UPGRADE','PCS',1,2,2 FROM online_orders;
SET CONSTRAINTS ALL IMMEDIATE;
COMMIT;`,
  );
  const snapshot = () =>
    sql(
      upgradeDatabase,
      `SELECT jsonb_build_object(
    'orders',(SELECT jsonb_agg(to_jsonb(o) ORDER BY id) FROM online_orders o),
    'items',(SELECT jsonb_agg(to_jsonb(i) ORDER BY order_id) FROM online_order_items i),
    'movements',(SELECT jsonb_agg(to_jsonb(m) ORDER BY id) FROM stock_movements m))`,
    );
  const before = snapshot();
  if (
    !before.includes('Live fixture') ||
    !before.includes('Historical fixture')
  )
    throw new Error('Upgrade fixtures missing before guard check.');
  let refusal = '';
  try {
    const migration28 = readFileSync(
      new URL(
        '../database/migrations/000028_online_ingredient_reservations.up.sql',
        import.meta.url,
      ),
      'utf8',
    );
    sql(upgradeDatabase, migration28);
  } catch (error) {
    refusal = error.message;
  }
  if (
    !refusal.includes('23514') ||
    !refusal.includes(
      'drain or reconcile live online orders before ingredient reservation migration',
    )
  )
    throw new Error(
      `Migration 28 did not refuse the live order as expected: ${refusal}`,
    );
  if (
    snapshot() !== before ||
    sql(upgradeDatabase, 'SELECT version,dirty FROM schema_migrations') !==
      '27|f' ||
    sql(
      upgradeDatabase,
      "SELECT to_regclass('public.online_order_stock_items') IS NULL",
    ) !== 't'
  )
    throw new Error(
      'Migration 28 refusal changed fixture data, schema, or migration version.',
    );
  console.log(
    'PASS: migration 28 refuses live orders atomically and preserves version 27 data.',
  );
  let migratorRefusal = '';
  try {
    run('docker', migrationArgs(upgradeDatabase, 'goto', '29'));
  } catch (error) {
    migratorRefusal = error.message;
  }
  if (
    !migratorRefusal.includes(
      'drain or reconcile live online orders before ingredient reservation migration',
    ) ||
    sql(upgradeDatabase, 'SELECT version,dirty FROM schema_migrations') !==
      '28|t' ||
    snapshot() !== before ||
    sql(
      upgradeDatabase,
      "SELECT to_regclass('public.online_order_stock_items') IS NULL",
    ) !== 't'
  )
    throw new Error(
      'Official migrator refusal did not preserve data and leave dirty version 28.',
    );
  // Only the disposable clone is forced back after verifying rollback above.
  run('docker', migrationArgs(upgradeDatabase, 'force', '27'));
  if (
    sql(upgradeDatabase, 'SELECT version,dirty FROM schema_migrations') !==
      '27|f' ||
    snapshot() !== before
  )
    throw new Error('Disposable upgrade clone recovery failed.');
  console.log(
    'PASS: official migrator refusal leaves dirty version 28; disposable clone recovered to version 27.',
  );
  sql(
    upgradeDatabase,
    `BEGIN;
    SELECT set_config('app.organization_id','28000000-0000-4000-8000-000000000010',true);
    UPDATE online_orders SET status='CANCELLED',revision=revision+1 WHERE id='28000000-0000-4000-8000-000000000020';
    COMMIT;`,
  );
  const drained = snapshot();
  run('docker', migrationArgs(upgradeDatabase, 'goto', '28'));
  if (
    sql(upgradeDatabase, 'SELECT version,dirty FROM schema_migrations') !==
      '28|f' ||
    snapshot() !== drained ||
    sql(
      upgradeDatabase,
      "SELECT to_regclass('public.online_order_stock_items') IS NOT NULL",
    ) !== 't'
  )
    throw new Error(
      'Official upgrade did not retain drained and historical order data.',
    );
  const rerun = spawnSync(
    'docker',
    migrationArgs(upgradeDatabase, 'goto', '28'),
    {
      cwd: root,
      encoding: 'utf8',
      timeout: 120_000,
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  if (
    rerun.status !== 0 ||
    !/no change/i.test(`${rerun.stdout}\n${rerun.stderr}`)
  )
    throw new Error(
      redact(
        `Upgrade rerun did not report no change: ${rerun.error ?? ''}\n${rerun.stderr ?? ''}\n${rerun.stdout ?? ''}`,
      ),
    );
  if (
    sql(upgradeDatabase, 'SELECT version,dirty FROM schema_migrations') !==
      '28|f' ||
    snapshot() !== drained
  )
    throw new Error(
      'Upgrade rerun changed migration version or historical data.',
    );
  console.log(
    'PASS: official 27-to-28 upgrade retains historical orders; rerun is unchanged.',
  );
  sql(
    upgradeDatabase,
    `INSERT INTO auth_rate_limits(scope,key_hash,attempts,window_end)
    SELECT scope,decode(repeat('28',32),'hex'),3,'2099-01-01T00:00:00Z'::timestamptz
    FROM unnest(ARRAY['LOGIN','REGISTER','FORGOT','RESET','storefront.quote','storefront.order','storefront.track']) AS scope;`,
  );
  const authSnapshot = () =>
    sql(
      upgradeDatabase,
      `SELECT COALESCE(jsonb_agg(to_jsonb(rate) ORDER BY scope,encode(key_hash,'hex')),'[]'::jsonb) FROM auth_rate_limits rate`,
    );
  const originalAuthRows = authSnapshot();
  const paymentScopesSQL = `INSERT INTO auth_rate_limits(scope,key_hash,attempts,window_end)
    SELECT scope,decode(repeat('29',32),'hex'),1,'2099-01-01T00:00:00Z'::timestamptz
    FROM unnest(ARRAY['storefront.payment.checkout','storefront.payment.recover','storefront.payment.status']) AS scope;`;
  let schemaRefusal = '';
  try {
    sql(upgradeDatabase, `BEGIN; ${paymentScopesSQL} ROLLBACK;`);
  } catch (error) {
    schemaRefusal = error.message;
  }
  if (
    !schemaRefusal.includes('23514') ||
    !schemaRefusal.includes('auth_rate_limits_scope_check') ||
    authSnapshot() !== originalAuthRows
  )
    throw new Error(
      'Version 28 did not reproduce the payment rate-limit scope constraint failure.',
    );
  console.log(
    'RED: version 28 rejects customer payment rate-limit scopes with SQLSTATE 23514.',
  );
  run('docker', migrationArgs(upgradeDatabase, 'goto', '29'));
  if (
    sql(upgradeDatabase, 'SELECT version,dirty FROM schema_migrations') !==
      '29|f' ||
    authSnapshot() !== originalAuthRows ||
    snapshot() !== drained
  )
    throw new Error(
      'Migration 29 changed existing auth rows or order history.',
    );
  sql(
    upgradeDatabase,
    `BEGIN;
    ${paymentScopesSQL}
    UPDATE auth_rate_limits SET attempts=attempts+1,window_end='2099-01-02T00:00:00Z'
    WHERE key_hash=decode(repeat('29',32),'hex') AND scope IN ('storefront.payment.checkout','storefront.payment.recover','storefront.payment.status');
    DO $$ BEGIN
      IF (SELECT count(*) FROM auth_rate_limits WHERE key_hash=decode(repeat('29',32),'hex') AND attempts=2 AND window_end='2099-01-02T00:00:00Z'::timestamptz)<>3 THEN
        RAISE EXCEPTION 'payment scope inserts or updates failed';
      END IF;
    END $$;
    COMMIT;`,
  );
  const paymentAuthRows = authSnapshot();
  let unknownScopeRefusal = '';
  try {
    sql(
      upgradeDatabase,
      "INSERT INTO auth_rate_limits(scope,key_hash,attempts,window_end) VALUES ('storefront.payment.bogus',decode(repeat('30',32),'hex'),1,'2099-01-01T00:00:00Z')",
    );
  } catch (error) {
    unknownScopeRefusal = error.message;
  }
  if (
    !unknownScopeRefusal.includes('23514') ||
    !unknownScopeRefusal.includes('auth_rate_limits_scope_check') ||
    authSnapshot() !== paymentAuthRows
  )
    throw new Error(
      'Migration 29 did not reject the unknown scope atomically.',
    );
  console.log(
    'PASS: migration 29 preserves existing auth rows; all three payment scopes insert/update; unknown scope rejected with SQLSTATE 23514.',
  );
  let downRefusal = '';
  try {
    run('docker', migrationArgs(upgradeDatabase, 'down', '1'));
  } catch (error) {
    downRefusal = error.message;
  }
  if (
    !downRefusal.includes(
      'cannot roll back payment rate-limit scopes while auth history uses them',
    ) ||
    sql(upgradeDatabase, 'SELECT version,dirty FROM schema_migrations') !==
      '28|t' ||
    authSnapshot() !== paymentAuthRows ||
    snapshot() !== drained
  )
    throw new Error(
      'Migration 29 down did not refuse atomically while preserving auth history.',
    );
  run('docker', migrationArgs(upgradeDatabase, 'force', '29'));
  if (
    sql(upgradeDatabase, 'SELECT version,dirty FROM schema_migrations') !==
      '29|f' ||
    authSnapshot() !== paymentAuthRows
  )
    throw new Error('Disposable migration 29 down-refusal recovery failed.');
  console.log(
    'PASS: migration 29 down refuses new-scope auth history atomically; dirty version 28 recovered only in disposable clone.',
  );
  if (
    sql(
      upgradeDatabase,
      `WITH removed AS (
    DELETE FROM auth_rate_limits WHERE key_hash=decode(repeat('29',32),'hex')
    AND scope IN ('storefront.payment.checkout','storefront.payment.recover','storefront.payment.status') RETURNING 1
  ) SELECT count(*) FROM removed`,
    ) !== '3' ||
    authSnapshot() !== originalAuthRows
  )
    throw new Error(
      'Task payment-scope fixture cleanup changed existing auth history.',
    );
  run('docker', migrationArgs(upgradeDatabase, 'down', '1'));
  if (
    sql(upgradeDatabase, 'SELECT version,dirty FROM schema_migrations') !==
      '28|f' ||
    authSnapshot() !== originalAuthRows ||
    snapshot() !== drained
  )
    throw new Error(
      'Migration 29 down changed existing auth rows or order history.',
    );
  let restoredScopeRefusal = '';
  try {
    sql(upgradeDatabase, `BEGIN; ${paymentScopesSQL} ROLLBACK;`);
  } catch (error) {
    restoredScopeRefusal = error.message;
  }
  if (
    !restoredScopeRefusal.includes('23514') ||
    !restoredScopeRefusal.includes('auth_rate_limits_scope_check') ||
    authSnapshot() !== originalAuthRows
  )
    throw new Error(
      'Migration 29 down failed to restore the version 28 scope whitelist.',
    );
  run('docker', migrationArgs(upgradeDatabase, 'goto', '29'));
  sql(upgradeDatabase, `BEGIN; ${paymentScopesSQL} ROLLBACK;`);
  const finalRerun = spawnSync(
    'docker',
    migrationArgs(upgradeDatabase, 'goto', '29'),
    {
      cwd: root,
      encoding: 'utf8',
      timeout: 120_000,
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  if (
    finalRerun.status !== 0 ||
    !/no change/i.test(`${finalRerun.stdout}\n${finalRerun.stderr}`) ||
    sql(upgradeDatabase, 'SELECT version,dirty FROM schema_migrations') !==
      '29|f' ||
    authSnapshot() !== originalAuthRows ||
    snapshot() !== drained
  )
    throw new Error(
      redact(
        `Migration 29 down/up/rerun changed auth rows or order history: ${finalRerun.error ?? ''}\n${finalRerun.stderr ?? ''}\n${finalRerun.stdout ?? ''}`,
      ),
    );
  console.log(
    'PASS: migration 29 down-to-28/up-to-29 and no-change rerun preserve existing auth rows and order history.',
  );
  run('docker', migrationArgs(upgradeDatabase, 'goto', '31'));
  const policyUpgradeFingerprint = `SELECT
    (SELECT count(*) FROM online_orders)::text || ':' ||
    (SELECT count(*) FROM pos_carts)::text || ':' ||
    (SELECT count(*) FROM sales)::text || ':' ||
    (SELECT count(*) FROM online_order_stock_items)::text || ':' ||
    (SELECT count(*) FROM stock_movements)::text`;
  const beforePolicyUpgrade = sql(upgradeDatabase, policyUpgradeFingerprint);
  run('docker', migrationArgs(upgradeDatabase, 'goto', '32'));
  if (
    sql(upgradeDatabase, 'SELECT version,dirty FROM schema_migrations') !==
    '32|f'
  )
    throw new Error('Expected clean schema 32 after policy upgrade.');
  if (sql(upgradeDatabase, policyUpgradeFingerprint) !== beforePolicyUpgrade)
    throw new Error(
      'Policy upgrade changed historical transaction or stock counts.',
    );
  if (
    sql(
      upgradeDatabase,
      `SELECT
    (SELECT count(*) FROM online_orders WHERE stock_policy<>'TRACKED') +
    (SELECT count(*) FROM pos_carts WHERE stock_policy<>'TRACKED') +
    (SELECT count(*) FROM sales WHERE stock_policy<>'TRACKED')`,
    ) !== '0'
  )
    throw new Error(
      'Policy upgrade did not preserve TRACKED historical defaults.',
    );
  console.log(
    'PASS: schema 31-to-32 upgrade preserves historical counts and TRACKED policies.',
  );
  const directoryBefore = sql(upgradeDatabase, 'SELECT storefront_directory()');
  const directoryGrants = sql(
    upgradeDatabase,
    "SELECT proacl::text FROM pg_proc WHERE oid='public.storefront_directory()'::regprocedure",
  );
  for (const version of ['33', '32', '33']) {
    run('docker', migrationArgs(upgradeDatabase, 'goto', version));
    if (
      sql(upgradeDatabase, 'SELECT version,dirty FROM schema_migrations') !==
      version + '|f'
    )
      throw new Error(
        'Directory metadata migration did not reach clean schema ' + version,
      );
    const directory = sql(
      upgradeDatabase,
      version === '32'
        ? 'SELECT storefront_directory()'
        : "SELECT COALESCE(jsonb_agg(entry - 'business_type' ORDER BY position),'[]'::jsonb) FROM jsonb_array_elements(storefront_directory()) WITH ORDINALITY AS items(entry,position)",
    );
    if (
      directory !== directoryBefore ||
      sql(upgradeDatabase, policyUpgradeFingerprint) !== beforePolicyUpgrade ||
      sql(
        upgradeDatabase,
        "SELECT proacl::text FROM pg_proc WHERE oid='public.storefront_directory()'::regprocedure",
      ) !== directoryGrants
    )
      throw new Error(
        'Directory metadata upgrade/rollback changed visibility, ordering, grants or stored counts.',
      );
  }
  console.log(
    'PASS: migration 33 upgrade/down-to-32/re-upgrade preserves directory, grants and historical counts.',
  );
  // Stripe Connect payment schema (000059-000060): populated legacy rows survive
  // down/up unchanged, and down refuses once connected history exists.
  run('docker', migrationArgs(upgradeDatabase, 'up'));
  const connectSnapshot = () =>
    sql(
      upgradeDatabase,
      // payment_method (000066) exists only above 65 and defaults every legacy
      // order to PROMPTPAY, so it is excluded when comparing across versions.
      `SELECT jsonb_build_object('orders',(SELECT jsonb_agg(to_jsonb(o)-'payment_method' ORDER BY id) FROM online_orders o),
        'movements',(SELECT count(*) FROM stock_movements))`,
    );
  const beforeConnect = connectSnapshot();
  run('docker', migrationArgs(upgradeDatabase, 'goto', '58'));
  if (
    sql(upgradeDatabase, 'SELECT version,dirty FROM schema_migrations') !==
      '58|f' ||
    sql(
      upgradeDatabase,
      "SELECT to_regclass('public.restaurant_payment_accounts') IS NULL",
    ) !== 't' ||
    connectSnapshot() !== beforeConnect
  )
    throw new Error('Connect migrations did not roll back cleanly to 58.');
  run('docker', migrationArgs(upgradeDatabase, 'up'));
  if (connectSnapshot() !== beforeConnect)
    throw new Error('Connect migrations changed legacy order history.');
  // Connected refunds (000061): down/up keeps legacy order history unchanged.
  // The downgrade's refusal of connected refund history is a guarded DO block
  // in the down migration, matching 000060.
  run('docker', migrationArgs(upgradeDatabase, 'goto', '60'));
  if (
    sql(upgradeDatabase, 'SELECT version,dirty FROM schema_migrations') !==
      '60|f' ||
    sql(
      upgradeDatabase,
      "SELECT count(*) FROM information_schema.columns WHERE table_name='online_refund_observations' AND column_name='account_id'",
    ) !== '0' ||
    connectSnapshot() !== beforeConnect
  )
    throw new Error(
      'Connected refund migration did not roll back cleanly to 60.',
    );
  run('docker', migrationArgs(upgradeDatabase, 'up'));
  if (connectSnapshot() !== beforeConnect)
    throw new Error('Connected refund migration changed legacy order history.');
  console.log(
    'PASS: Connect refund migration 61 down/up preserves legacy history.',
  );
  // Random storefront slugs (000062): the fixture slug rotates to s-<16 hex>,
  // the old slug stays resolvable as an alias, and down restores it exactly.
  run('docker', migrationArgs(upgradeDatabase, 'goto', '61'));
  const version = () =>
    sql(upgradeDatabase, 'SELECT version,dirty FROM schema_migrations');
  const slugState = () =>
    sql(
      upgradeDatabase,
      `SELECT slug FROM storefronts WHERE organization_id='28000000-0000-4000-8000-000000000010'`,
    );
  if (version() !== '61|f' || slugState() !== 'upgrade-fixture')
    throw new Error('Expected clean schema 61 with the original fixture slug.');
  const beforeSlugs = connectSnapshot();
  run('docker', migrationArgs(upgradeDatabase, 'goto', '62'));
  const rotated = slugState();
  if (
    version() !== '62|f' ||
    !/^s-[0-9a-f]{16}$/.test(rotated) ||
    sql(
      upgradeDatabase,
      `SELECT count(*) FROM storefront_slug_aliases WHERE slug='upgrade-fixture' AND is_migration_origin`,
    ) !== '1' ||
    sql(
      upgradeDatabase,
      `SELECT storefront_tracking_resolve('upgrade-fixture','28000000-0000-4000-8000-000000000021',repeat('c',64))::text`,
    ) !== '28000000-0000-4000-8000-000000000010' ||
    sql(
      upgradeDatabase,
      `SELECT storefront_tracking_resolve('${rotated}','28000000-0000-4000-8000-000000000021',repeat('c',64))::text`,
    ) !== '28000000-0000-4000-8000-000000000010' ||
    connectSnapshot() !== beforeSlugs
  )
    throw new Error(
      'Migration 62 did not rotate the slug, keep the old alias resolvable, or preserve history.',
    );
  let slugUpdateRefusal = '';
  try {
    sql(
      upgradeDatabase,
      `BEGIN; SELECT set_config('app.organization_id','28000000-0000-4000-8000-000000000010',true);
      UPDATE storefronts SET slug='renamed-fixture' WHERE organization_id='28000000-0000-4000-8000-000000000010'; COMMIT;`,
    );
  } catch (error) {
    slugUpdateRefusal = error.message;
  }
  if (
    !slugUpdateRefusal.includes('storefront slug is immutable') ||
    slugState() !== rotated
  )
    throw new Error('Migration 62 did not make storefront slugs immutable.');
  run('docker', migrationArgs(upgradeDatabase, 'goto', '61'));
  if (
    version() !== '61|f' ||
    slugState() !== 'upgrade-fixture' ||
    sql(
      upgradeDatabase,
      "SELECT to_regclass('public.storefront_slug_aliases') IS NULL",
    ) !== 't' ||
    connectSnapshot() !== beforeSlugs
  )
    throw new Error('Migration 62 down did not restore the original slug.');
  run('docker', migrationArgs(upgradeDatabase, 'goto', '62'));
  const reRotated = slugState();
  if (version() !== '62|f' || !/^s-[0-9a-f]{16}$/.test(reRotated))
    throw new Error('Migration 62 re-upgrade did not rotate the slug again.');
  run('docker', migrationArgs(upgradeDatabase, 'goto', '66'));
  if (version() !== '66|f' || slugState() !== reRotated)
    throw new Error('Upgrade past 62 changed the rotated slug.');
  // Cash pickup (000066): legacy orders read as PROMPTPAY and down/up keeps
  // their history; the down refuses once a cash order exists.
  const methods = () =>
    sql(
      upgradeDatabase,
      "SELECT string_agg(DISTINCT payment_method,',') FROM online_orders",
    );
  const beforeCash = connectSnapshot();
  if (methods() !== 'PROMPTPAY')
    throw new Error('Migration 66 did not default legacy orders to PromptPay.');
  run('docker', migrationArgs(upgradeDatabase, 'goto', '65'));
  if (
    version() !== '65|f' ||
    sql(
      upgradeDatabase,
      "SELECT count(*) FROM information_schema.columns WHERE table_name IN ('online_orders','pos_checkouts') AND column_name IN ('payment_method','cash_order_id')",
    ) !== '0' ||
    connectSnapshot() !== beforeCash
  )
    throw new Error('Migration 66 down did not restore version 65 cleanly.');
  run('docker', migrationArgs(upgradeDatabase, 'goto', '66'));
  if (
    version() !== '66|f' ||
    methods() !== 'PROMPTPAY' ||
    connectSnapshot() !== beforeCash
  )
    throw new Error('Migration 66 re-upgrade changed legacy order history.');
  const cashDown = readFileSync(
    new URL(
      '../database/migrations/000066_online_cash_pickup.down.sql',
      import.meta.url,
    ),
    'utf8',
  );
  let cashRefusal = '';
  try {
    sql(
      upgradeDatabase,
      // Synthetic cash history inside one transaction that the down must abort.
      `BEGIN;
      SELECT set_config('app.organization_id','28000000-0000-4000-8000-000000000010',true);
      ALTER TABLE online_orders DISABLE TRIGGER USER;
      UPDATE online_orders SET payment_method='CASH' WHERE id='28000000-0000-4000-8000-000000000021';
      ALTER TABLE online_orders ENABLE TRIGGER USER;
      ${cashDown.replace(/^BEGIN;|COMMIT;\s*$/gm, '')}
      COMMIT;`,
    );
  } catch (error) {
    cashRefusal = error.message;
  }
  if (
    !cashRefusal.includes('cash orders exist') ||
    version() !== '66|f' ||
    methods() !== 'PROMPTPAY'
  )
    throw new Error(
      `Migration 66 down did not refuse cash history atomically: ${redact(cashRefusal)}`,
    );
  console.log(
    'PASS: migration 66 defaults legacy orders to PromptPay, down/up preserves history, and down refuses cash history.',
  );
  console.log(
    'PASS: migration 62 rotates slugs, keeps old slugs as aliases, blocks slug edits, and down/up restores exactly.',
  );
  const trackingTriggers = () =>
    sql(
      upgradeDatabase,
      "SELECT count(*) FROM pg_trigger WHERE tgname IN ('storefront_tracking_order_updated','storefront_tracking_payment_updated') AND NOT tgisinternal",
    );
  run('docker', migrationArgs(upgradeDatabase, 'goto', '67'));
  if (version() !== '67|f' || trackingTriggers() !== '2' || connectSnapshot() !== beforeCash)
    throw new Error('Migration 67 did not install the tracking triggers cleanly.');
  run('docker', migrationArgs(upgradeDatabase, 'goto', '68'));
  if (version() !== '68|f' || trackingTriggers() !== '2' || connectSnapshot() !== beforeCash)
    throw new Error('Migration 68 did not preserve the existing order history.');
  run('docker', migrationArgs(upgradeDatabase, 'goto', '67'));
  if (version() !== '67|f' || trackingTriggers() !== '2' || connectSnapshot() !== beforeCash)
    throw new Error('Migration 68 did not roll back cleanly before any completed delivery.');
  run('docker', migrationArgs(upgradeDatabase, 'goto', '66'));
  if (version() !== '66|f' || trackingTriggers() !== '0' || connectSnapshot() !== beforeCash)
    throw new Error('Migration 67 rollback did not remove the tracking triggers cleanly.');
  console.log('PASS: migration 67 adds and removes tracking triggers without changing order history.');
  sql(
    upgradeDatabase,
    `BEGIN;
SELECT set_config('app.organization_id','28000000-0000-4000-8000-000000000010',true);
INSERT INTO restaurant_payment_accounts(organization_id,account_id,livemode) VALUES ('28000000-0000-4000-8000-000000000010','acct_downgradeguard',false);
COMMIT;`,
  );
  let connectRefusal = '';
  try {
    run('docker', migrationArgs(upgradeDatabase, 'goto', '58'));
  } catch (error) {
    connectRefusal = error.message;
  }
  if (
    !connectRefusal.includes('Connected payment accounts exist') ||
    sql(upgradeDatabase, 'SELECT count(*) FROM restaurant_payment_accounts') !==
      '1'
  )
    throw new Error(
      'Connect downgrade did not refuse while connected accounts exist.',
    );
  console.log(
    'PASS: Connect migrations 59-60 down/up preserve legacy history and refuse to discard connected accounts.',
  );
  // The refusal stops inside 59's down, after 60-64 already rolled back
  // (restoring the original slug). Recover only this disposable clone to a
  // clean latest schema, which rotates the slug again.
  if (version() !== '58|t' || slugState() !== 'upgrade-fixture')
    throw new Error('Unexpected state after the Connect downgrade refusal.');
  run('docker', migrationArgs(upgradeDatabase, 'force', '59'));
  run('docker', migrationArgs(upgradeDatabase, 'up'));
  const latestRotated = slugState();
  if (version() !== '68|f' || !/^s-[0-9a-f]{16}$/.test(latestRotated))
    throw new Error(
      'Disposable Connect refusal recovery did not rotate again.',
    );
  // An order placed after rotation carries the random slug in its links, so
  // the downgrade must refuse instead of silently breaking them.
  sql(
    upgradeDatabase,
    `BEGIN;
SELECT set_config('app.organization_id','28000000-0000-4000-8000-000000000010',true);
INSERT INTO online_orders(id,organization_id,branch_id,terminal_id,stock_location_id,status,customer_name,contact_phone,store_name,estimated_total,access_hash,request_fingerprint,created_at) VALUES
 ('28000000-0000-4000-8000-000000000062','28000000-0000-4000-8000-000000000010','28000000-0000-4000-8000-000000000011','28000000-0000-4000-8000-000000000016','28000000-0000-4000-8000-000000000015','CANCELLED','Post-rotation fixture','000','Fixture',2,repeat('e',64),repeat('f',64),now()+interval '1 second');
INSERT INTO online_order_items(organization_id,order_id,variant_id,product_name,variant_name,sku,unit,quantity,unit_price,line_total)
 VALUES('28000000-0000-4000-8000-000000000010','28000000-0000-4000-8000-000000000062','28000000-0000-4000-8000-000000000014','Fixture','Fixture','UPGRADE','PCS',1,2,2);
SET CONSTRAINTS ALL IMMEDIATE;
COMMIT;`,
  );
  let slugDownRefusal = '';
  try {
    run('docker', migrationArgs(upgradeDatabase, 'goto', '61'));
  } catch (error) {
    slugDownRefusal = error.message;
  }
  if (
    !slugDownRefusal.includes(
      'Online orders were placed under rotated storefront slugs',
    ) ||
    version() !== '61|t' ||
    slugState() !== latestRotated
  )
    throw new Error(
      'Migration 62 down did not refuse to break links for post-rotation orders.',
    );
  // Only the disposable clone is forced back after verifying the refusal.
  run('docker', migrationArgs(upgradeDatabase, 'force', '62'));
  if (version() !== '62|f' || slugState() !== latestRotated)
    throw new Error('Disposable migration 62 down-refusal recovery failed.');
  console.log(
    'PASS: migration 62 down refuses once orders were placed under rotated slugs; disposable clone recovered.',
  );
  run('docker', migrationArgs(database, 'up'));
  run('docker', migrationArgs(database, 'goto', '50'));
  if (
    sql(database, 'SELECT version,dirty FROM schema_migrations') !== '50|f' ||
    sql(database, "SELECT to_regclass('public.storefront_ratings') IS NULL") !==
      't'
  )
    throw new Error(
      'Empty ratings migration did not roll back cleanly to version 50.',
    );
  run('docker', migrationArgs(database, 'goto', '51'));
  run('docker', migrationArgs(database, 'up'));
  run('docker', migrationArgs(database, 'goto', '58'));
  if (
    sql(database, 'SELECT version,dirty FROM schema_migrations') !== '58|f' ||
    sql(
      database,
      "SELECT count(*) FROM information_schema.columns WHERE table_name='storefront_ratings' AND column_name IN ('comment','created_at')",
    ) !== '0'
  ) {
    throw new Error(
      'Empty review comment migration did not roll back cleanly.',
    );
  }
  run('docker', migrationArgs(database, 'up'));
  sql(
    database,
    readFileSync(
      new URL('../database/menu-only-policy-check.sql', import.meta.url),
      'utf8',
    ),
  );
  console.log(
    'PASS: official migrations and no-change rerun applied only to new task-owned tmpfs PostgreSQL.',
  );
  run('docker', [
    'exec',
    containerID,
    'psql',
    '-U',
    'smartpos_dev',
    '-d',
    database,
    '-v',
    'ON_ERROR_STOP=1',
    '-c',
    "CREATE TABLE single_store_acceptance_marker(marker text NOT NULL); INSERT INTO single_store_acceptance_marker VALUES ('ephemeral-single-store'); GRANT SELECT ON single_store_acceptance_marker TO smartpos_runtime;",
  ]);
  const testPattern =
    process.env.SMARTPOS_SINGLE_STORE_TEST_PATTERN ??
    '^(TestSingleStoreIsolatedDatabase|TestCustomerPaymentRateLimitScopesIsolatedDatabase)$';
  console.log(`SCOPE: Go integration test pattern ${testPattern}`);
  const testOutput = run(
    'go',
    [
      'test',
      '-count=1',
      '-timeout=14m',
      '-v',
      './internal/modules/storefront',
      '-run',
      testPattern,
    ],
    {
      cwd: apiRoot,
      // The aggregate allows up to 13 minutes and needs time to report its result.
      timeout: 15 * 60_000,
      env: {
        ...process.env,
        SMARTPOS_SINGLE_STORE_TEST_DSN: `postgres://smartpos_dev:${password}@127.0.0.1:${port}/${database}?sslmode=disable`,
      },
    },
  );
  console.log(redact(testOutput));
  assertIntegrationTestsRan(testOutput);
  console.log(
    'PASS: selected integration acceptance cases completed without skips.',
  );
  const completedDeliveries = () => sql(database, "SELECT count(*) FROM online_orders WHERE fulfillment='DELIVERY' AND status='COMPLETED'");
  const completedBeforeRollback = completedDeliveries();
  if (completedBeforeRollback !== '0') {
    let refusal = '';
    try {
      sql(database, readFileSync(new URL('../database/migrations/000068_store_delivery_completion.down.sql', import.meta.url), 'utf8'));
    } catch (error) {
      refusal = error.message;
    }
    if (!refusal.includes('cannot roll back while completed delivery orders exist') ||
        completedDeliveries() !== completedBeforeRollback ||
        sql(database, 'SELECT version,dirty FROM schema_migrations') !== '68|f') {
      throw new Error('Migration 68 rollback did not preserve completed delivery history.');
    }
    console.log('PASS: migration 68 refuses to roll back completed deliveries.');
  }
  const ratingsCount = sql(database, 'SELECT count(*) FROM storefront_ratings');
  if (ratingsCount !== '0') {
    const schemaBeforeRollback = sql(
      database,
      'SELECT version,dirty FROM schema_migrations',
    );
    const rollback = readFileSync(
      new URL(
        '../database/migrations/000051_storefront_ratings.down.sql',
        import.meta.url,
      ),
      'utf8',
    );
    let rejected = false;
    try {
      sql(database, rollback);
    } catch (error) {
      if (!error.message.includes('Storefront ratings exist; preserve them'))
        throw error;
      rejected = true;
    }
    if (
      !rejected ||
      sql(database, 'SELECT count(*) FROM storefront_ratings') !==
        ratingsCount ||
      sql(database, 'SELECT version,dirty FROM schema_migrations') !==
        schemaBeforeRollback
    )
      throw new Error(
        'Ratings rollback did not preserve existing ratings and schema.',
      );
    console.log('PASS: ratings downgrade refuses to discard existing ratings.');
  }
  const writtenReviews =
    "SELECT count(*) FROM storefront_ratings WHERE comment <> ''";
  const writtenCount = sql(database, writtenReviews);
  if (writtenCount !== '0') {
    let refused = false;
    try {
      sql(
        database,
        readFileSync(
          new URL(
            '../database/migrations/000064_storefront_review_comments.down.sql',
            import.meta.url,
          ),
          'utf8',
        ),
      );
    } catch (error) {
      if (
        !error.message.includes(
          'Storefront review comments exist; preserve them',
        )
      )
        throw error;
      refused = true;
    }
    if (!refused || sql(database, writtenReviews) !== writtenCount) {
      throw new Error(
        'Review comment rollback did not preserve written reviews.',
      );
    }
    console.log('PASS: review downgrade refuses to discard written comments.');
  }
  verifyPickupRecovery((statement) => sql(database, statement));
  console.log(
    'PASS: Pickup downgrade preserves incomplete data under administrator and FORCE RLS owner roles.',
  );
} catch (error) {
  console.error(redact(error.message));
  process.exitCode = 1;
} finally {
  try {
    if (ownsContainer()) {
      run('docker', ['stop', containerID]);
      console.log(
        'CLEANUP: stopped only task-owned tmpfs PostgreSQL; its disposable fixtures were removed.',
      );
    }
  } catch (error) {
    console.error(redact(error.message));
    process.exitCode = 1;
  }
  try {
    if (ownsNetwork()) {
      run('docker', ['network', 'rm', networkID]);
      console.log('CLEANUP: removed only task-owned test network.');
    }
  } catch (error) {
    console.error(redact(error.message));
    process.exitCode = 1;
  }
}
