export type RequestOriginInput = {
  nextUrl: { origin: string; protocol: string };
  headers: Headers;
};

function firstHeaderValue(request: RequestOriginInput, name: string) {
  return request.headers.get(name)?.split(",", 1)[0]?.trim();
}

export function expectedRequestOrigin(
  request: RequestOriginInput,
  trustProxyHeaders = false,
) {
  const forwardedHost = trustProxyHeaders
    ? firstHeaderValue(request, "x-forwarded-host")
    : undefined;
  const host = forwardedHost || firstHeaderValue(request, "host");
  const forwardedProto = trustProxyHeaders
    ? firstHeaderValue(request, "x-forwarded-proto")
    : undefined;
  const protocol = forwardedProto || request.nextUrl.protocol.replace(":", "");
  return host ? `${protocol}://${host}` : request.nextUrl.origin;
}

export function isCrossSiteMutation(
  request: RequestOriginInput,
  trustProxyHeaders = false,
) {
  const fetchSite = request.headers.get("sec-fetch-site");
  const origin = request.headers.get("origin");
  if (fetchSite === "cross-site") return true;
  return Boolean(
    origin && origin !== expectedRequestOrigin(request, trustProxyHeaders),
  );
}
