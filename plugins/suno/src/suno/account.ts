/**
 * Reads the Suno plan, credits left and the monthly download allowance.
 *
 * Read-only. Use before suno.create and suno.download to see what they can spend.
 */
export default async function (
  ctx: Context,
  _session: Session | null,
  _opts?: {},
): Promise<{ plan: string; creditsLeft: number; downloadsUsed: number | null; downloadsLimit: number | null; models: string[] }> {
  const b: any = await ctx.fns.suno.api({ path: '/api/billing/info/' });
  return {
    plan: b.plan?.name ?? '',
    creditsLeft: b.total_credits_left,
    downloadsUsed: b.download_usage?.current_period_downloads_used ?? null,
    downloadsLimit: b.download_usage?.current_period_downloads_limit ?? null,
    models: (b.models ?? []).filter((m: any) => m.can_use).map((m: any) => m.name),
  };
}
