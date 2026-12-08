const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const test = require('node:test');

const {
  normalizeDatabaseUrlEnvironment,
  resolveDatabaseUrlConfiguration,
} = require('../dist/databaseUrl.js');

const databaseUrl = 'postgresql://db.example/watchtube?schema=public';

function loadDatabaseModule(environment) {
  const childEnvironment = { ...process.env, NODE_ENV: 'test' };
  for (const name of [
    'DATABASE_URL',
    'WATCHTUBE_DATABASE_URL',
    'DATABASE_URL_UNPOOLED',
    'WATCHTUBE_DIRECT_URL',
  ]) {
    delete childEnvironment[name];
  }
  Object.assign(childEnvironment, environment);

  return spawnSync(
    process.execPath,
    [
      '-e',
      "require('./dist/index.js'); process.stdout.write(JSON.stringify({ databaseUrl: process.env.DATABASE_URL, prismaUrl: process.env.WATCHTUBE_DATABASE_URL }));",
    ],
    {
      cwd: path.resolve(__dirname, '..'),
      encoding: 'utf8',
      env: childEnvironment,
    },
  );
}

test('uses DATABASE_URL as the canonical URL when it is the only setting', () => {
  const environment = { DATABASE_URL: databaseUrl };

  const configuration = normalizeDatabaseUrlEnvironment(environment);

  assert.deepEqual(configuration, {
    status: 'configured',
    url: databaseUrl,
    source: 'DATABASE_URL',
  });
  assert.equal(environment.DATABASE_URL, databaseUrl);
  assert.equal(environment.WATCHTUBE_DATABASE_URL, databaseUrl);
});

test('database package gives Prisma the canonical URL before client initialization', () => {
  const result = loadDatabaseModule({ DATABASE_URL: databaseUrl });

  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), {
    databaseUrl,
    prismaUrl: databaseUrl,
  });
});

test('supports WATCHTUBE_DATABASE_URL as the legacy setting when DATABASE_URL is absent', () => {
  const environment = { WATCHTUBE_DATABASE_URL: databaseUrl };

  const configuration = normalizeDatabaseUrlEnvironment(environment);

  assert.deepEqual(configuration, {
    status: 'configured',
    url: databaseUrl,
    source: 'WATCHTUBE_DATABASE_URL',
  });
  assert.equal(environment.DATABASE_URL, databaseUrl);
  assert.equal(environment.WATCHTUBE_DATABASE_URL, databaseUrl);
});

test('database package fails startup on mismatched URLs without printing either URL', () => {
  const firstUrl = 'postgresql://first-db.example/watchtube';
  const secondUrl = 'postgresql://second-db.example/watchtube';
  const result = loadDatabaseModule({
    DATABASE_URL: firstUrl,
    WATCHTUBE_DATABASE_URL: secondUrl,
  });

  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /DATABASE_URL_MISMATCH/);
  assert.doesNotMatch(result.stderr, /first-db|second-db|postgresql:\/\//);
});

test('accepts equivalent URLs after trimming and normalizes both variables', () => {
  const environment = {
    DATABASE_URL: ` ${databaseUrl} `,
    WATCHTUBE_DATABASE_URL: databaseUrl,
  };

  const configuration = normalizeDatabaseUrlEnvironment(environment);

  assert.equal(configuration.status, 'configured');
  assert.equal(configuration.source, 'DATABASE_URL');
  assert.equal(environment.DATABASE_URL, databaseUrl);
  assert.equal(environment.WATCHTUBE_DATABASE_URL, databaseUrl);
});

test('rejects differing URLs without exposing either URL', () => {
  const firstUrl = 'postgresql://first-db.example/watchtube';
  const secondUrl = 'postgresql://second-db.example/watchtube';
  const result = resolveDatabaseUrlConfiguration({
    DATABASE_URL: firstUrl,
    WATCHTUBE_DATABASE_URL: secondUrl,
  });

  assert.equal(result.status, 'invalid');
  assert.equal(result.code, 'DATABASE_URL_MISMATCH');
  assert.doesNotMatch(result.message, /first-db|second-db|postgresql:\/\//);
  assert.throws(
    () => normalizeDatabaseUrlEnvironment({
      DATABASE_URL: firstUrl,
      WATCHTUBE_DATABASE_URL: secondUrl,
    }),
    (error) => {
      assert.match(error.message, /DATABASE_URL_MISMATCH/);
      assert.doesNotMatch(error.message, /first-db|second-db|postgresql:\/\//);
      return true;
    },
  );
});

test('reports missing configuration without inventing a fallback URL', () => {
  const environment = {};

  const configuration = normalizeDatabaseUrlEnvironment(environment);

  assert.deepEqual(configuration, { status: 'missing' });
  assert.equal(environment.DATABASE_URL, undefined);
  assert.equal(environment.WATCHTUBE_DATABASE_URL, undefined);
});

test('rejects malformed or non-PostgreSQL URLs with a sanitized configuration error', () => {
  for (const url of ['not-a-url', 'mysql://db.example/watchtube', 'postgresql://']) {
    const result = resolveDatabaseUrlConfiguration({ DATABASE_URL: url });

    assert.equal(result.status, 'invalid');
    assert.equal(result.code, 'DATABASE_URL_INVALID');
    assert.doesNotMatch(result.message, /db\.example|not-a-url|mysql:|postgresql:\/\//);
  }
});
