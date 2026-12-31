// Add this statement to the same guarded batch that creates a real user.
// If the proof failed, the generated user ID does not exist and no event is emitted.
export function signupAlert(db: D1Database, id: string, country?: string) {
  if (!country) return [];
  return [
    db
      .prepare(
        "INSERT INTO ops_telegram_events(id,kind,user_id,detail,at) SELECT 'signup:'||id,'signup',id,?,created_at FROM users WHERE id=? AND EXISTS(SELECT 1 FROM ops_telegram_settings WHERE id=1)",
      )
      .bind(country, id),
  ];
}

export function signupCountry(
  env: HostedEnv,
  request: Request,
): string | undefined {
  if (!env.OPS_TELEGRAM_QUEUE) return undefined;
  const country = (request as Request & { cf?: { country?: string } }).cf
    ?.country;
  return country && /^[A-Z]{2}$/.test(country) && country !== 'XX'
    ? country
    : 'unknown';
}
