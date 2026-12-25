// Emit a single OTLP span for each accepted control, never for status polls.
export async function controlSpan(env: {HONEYCOMB_API_KEY: string; VERSION: {id: string}},
                                  operation: string, start: number, status: number) {
  if (!env.HONEYCOMB_API_KEY) return;
  const id = () => crypto.randomUUID().replaceAll('-', '');
  const tags = {
    'service.name': 'dns-doom-container', 'service.version': env.VERSION.id,
    'deployment.environment': 'preview', 'telemetry.scope': 'personal',
  };
  const attributes = Object.entries(tags).map(([key,stringValue]) => ({key,value:{stringValue}}));
  const span = {
    traceId:id(), spanId:id().slice(0,16), name:operation, kind:2,
    startTimeUnixNano:start+'000000', endTimeUnixNano:Date.now()+'000000',
    status:{code:status >= 500 ? 2 : 0},
  };
  const result = await fetch('https://api.honeycomb.io/v1/traces', {
    method:'POST', redirect:'error', signal:AbortSignal.timeout(2000),
    headers:{'Content-Type':'application/json','x-honeycomb-team':env.HONEYCOMB_API_KEY},
    body:JSON.stringify({resourceSpans:[{resource:{attributes},scopeSpans:[{scope:{name:tags['service.name']},spans:[span]}]}]}),
  });
  await result.body?.cancel();
}
