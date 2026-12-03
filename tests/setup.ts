// Tests run against a real Postgres (CI: a service container). Default: local wga_test database.
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? 'postgres://wga:wga@localhost:5432/wga_test';
process.env.APP_URL = 'https://admin.example.test';
process.env.SESSION_SECRET = 'test-secret-test-secret-test-secret-1234';
