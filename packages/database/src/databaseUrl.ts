export type DatabaseUrlConfiguration =
  | {
      status: 'configured';
      url: string;
      source: 'DATABASE_URL' | 'WATCHTUBE_DATABASE_URL';
    }
  | { status: 'missing' }
  | {
      status: 'invalid';
      code: 'DATABASE_URL_MISMATCH' | 'DATABASE_URL_INVALID';
      message: string;
    };

type DatabaseUrlEnvironment = {
  DATABASE_URL?: string;
  WATCHTUBE_DATABASE_URL?: string;
};

function invalidConfiguration(
  code: 'DATABASE_URL_MISMATCH' | 'DATABASE_URL_INVALID',
): DatabaseUrlConfiguration {
  if (code === 'DATABASE_URL_MISMATCH') {
    return {
      status: 'invalid',
      code,
      message:
        'Database configuration error: DATABASE_URL and WATCHTUBE_DATABASE_URL must match. (DATABASE_URL_MISMATCH)',
    };
  }

  return {
    status: 'invalid',
    code,
    message:
      'Database configuration error: a valid PostgreSQL connection URL is required. (DATABASE_URL_INVALID)',
  };
}

export function resolveDatabaseUrlConfiguration(
  environment: DatabaseUrlEnvironment,
): DatabaseUrlConfiguration {
  const databaseUrl = environment.DATABASE_URL?.trim() || undefined;
  const watchtubeDatabaseUrl = environment.WATCHTUBE_DATABASE_URL?.trim() || undefined;

  if (databaseUrl && watchtubeDatabaseUrl && databaseUrl !== watchtubeDatabaseUrl) {
    return invalidConfiguration('DATABASE_URL_MISMATCH');
  }

  const url = databaseUrl ?? watchtubeDatabaseUrl;
  if (!url) return { status: 'missing' };

  try {
    const parsedUrl = new URL(url);
    if (
      /\s/.test(url)
      || !['postgres:', 'postgresql:'].includes(parsedUrl.protocol)
      || !parsedUrl.hostname
    ) {
      return invalidConfiguration('DATABASE_URL_INVALID');
    }
  } catch {
    return invalidConfiguration('DATABASE_URL_INVALID');
  }

  return {
    status: 'configured',
    url,
    source: databaseUrl ? 'DATABASE_URL' : 'WATCHTUBE_DATABASE_URL',
  };
}

export function normalizeDatabaseUrlEnvironment(
  environment: DatabaseUrlEnvironment,
): DatabaseUrlConfiguration {
  const configuration = resolveDatabaseUrlConfiguration(environment);
  if (configuration.status === 'invalid') {
    throw new Error(configuration.message);
  }

  if (configuration.status === 'configured') {
    environment.DATABASE_URL = configuration.url;
    environment.WATCHTUBE_DATABASE_URL = configuration.url;
  }

  return configuration;
}
