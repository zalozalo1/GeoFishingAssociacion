export function resolveApiUrl(configuredValue: string | undefined, developmentHostUri: string | null | undefined): string {
  const configured = configuredValue?.trim() || 'auto';
  if (configured.toLowerCase() !== 'auto') {
    if (!/^https?:\/\//i.test(configured)) {
      throw new Error('EXPO_PUBLIC_API_URL must be auto or an http(s) URL');
    }
    return configured.replace(/\/+$/, '');
  }

  if (!developmentHostUri) {
    throw new Error('EXPO_PUBLIC_API_URL=auto requires an Expo development host');
  }
  const candidate = developmentHostUri.includes('://') ? developmentHostUri : `http://${developmentHostUri}`;
  const hostname = new URL(candidate).hostname;
  if (!hostname) throw new Error('Expo did not provide a usable development host');
  const address = hostname.includes(':') && !hostname.startsWith('[') ? `[${hostname}]` : hostname;
  return `http://${address}:8000`;
}

interface ValidationIssue {
  loc?: unknown;
  msg?: unknown;
}

export function responseErrorMessage(body: unknown): string {
  if (!body || typeof body !== 'object') return 'Request failed';
  const record = body as Record<string, unknown>;
  if (typeof record.message === 'string') return record.message;
  if (typeof record.detail === 'string') return record.detail;
  if (!Array.isArray(record.detail)) return 'Request failed';

  const messages = record.detail.flatMap((entry) => {
    if (!entry || typeof entry !== 'object') return [];
    const issue = entry as ValidationIssue;
    if (typeof issue.msg !== 'string') return [];
    const location = Array.isArray(issue.loc)
      ? issue.loc.filter((part) => part !== 'body').map(String).join('.')
      : '';
    return [location ? `${location}: ${issue.msg}` : issue.msg];
  });
  return messages.length ? messages.join('\n') : 'Request failed';
}
