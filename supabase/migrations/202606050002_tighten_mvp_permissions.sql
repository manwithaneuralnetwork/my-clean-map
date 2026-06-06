revoke execute on function public.get_hotspot_claim_counts(uuid[]) from public, anon;
revoke execute on function public.claim_hotspot(uuid) from public, anon;
grant execute on function public.get_hotspot_claim_counts(uuid[]) to authenticated;
grant execute on function public.claim_hotspot(uuid) to authenticated;

create policy "No browser access to search cache"
  on public.search_cache for select
  to anon, authenticated
  using (false);
