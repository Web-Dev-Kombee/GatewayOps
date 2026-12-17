import { Knex } from 'knex';

// Serves the logs page's combined filters (service + status, ordered by time):
// lets Postgres read only the matching service's rows instead of every row with that status.
export async function up(knex: Knex) {
  return knex.schema.alterTable('api_logs', (table) => {
    table.index(['service_id', 'status_code', 'created_at'], 'idx_api_logs_service_status_created');
  });
}

export async function down(knex: Knex) {
  return knex.schema.alterTable('api_logs', (table) => {
    table.dropIndex(['service_id', 'status_code', 'created_at'], 'idx_api_logs_service_status_created');
  });
}
