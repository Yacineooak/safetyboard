/** Liveness for the container healthcheck: the server answers. Needs no session or upstream. */
export function GET() {
  return Response.json({ status: 'ok' }, { headers: { 'cache-control': 'no-store' } });
}
