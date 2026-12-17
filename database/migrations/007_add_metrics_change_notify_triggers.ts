import { Knex } from 'knex';

// Tables the dashboard metrics are computed from. Any write to them must invalidate
// the API's metrics cache, including writes that bypass the API (ingest jobs, psql).
const TABLES = ['api_logs', 'auth_events', 'rate_limit_violations'];

export async function up(knex: Knex) {
  // Statement-level: a bulk insert sends one notification, not one per row.
  // NOTIFY is delivered on commit, so the API never invalidates for rolled-back writes.
  await knex.raw(`
    CREATE OR REPLACE FUNCTION notify_metrics_data_changed() RETURNS trigger AS $$
    BEGIN
      PERFORM pg_notify('metrics_data_changed', TG_TABLE_NAME);
      RETURN NULL;
    END;
    $$ LANGUAGE plpgsql;
  `);

  for (const table of TABLES) {
    await knex.raw(`
      CREATE TRIGGER ${table}_metrics_changed
      AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON ${table}
      FOR EACH STATEMENT EXECUTE FUNCTION notify_metrics_data_changed();
    `);
  }
}

export async function down(knex: Knex) {
  for (const table of TABLES) {
    await knex.raw(`DROP TRIGGER IF EXISTS ${table}_metrics_changed ON ${table};`);
  }
  await knex.raw('DROP FUNCTION IF EXISTS notify_metrics_data_changed();');
}
