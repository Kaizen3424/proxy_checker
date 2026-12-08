/** Static code samples for the docs page (kept out of .astro frontmatter). */

/** Minimal HTML escaping for set:html usage of code samples. */
export function htmlEscape(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export const proxiesJson = `{
  "data": [
    {
      "id": "1.2.3.4:1080",
      "ip": "1.2.3.4",
      "port": 1080,
      "protocol": "socks5",
      "latencyMs": 312,
      "exitIp": "5.6.7.8",
      "country": "NL",
      "city": "Amsterdam",
      "asn": "AS60781",
      "isp": "LeaseWeb",
      "anonymity": "elite",
      "uptimePct": 95,
      "ssl": true,
      "lastChecked": "2026-12-08T17:58:41.000Z",
      "firstSeen": "2026-12-01T09:00:00.000Z",
      "sources": ["monosans", "geonode"],
      "score": 2419
    }
  ],
  "pagination": { "total": 1734, "nextCursor": "eyJ2IjoicjEiLCJvIjo1MH0" },
  "meta": { "lastUpdatedAt": "2026-12-08T18:00:03.000Z", "version": "rXYZ" }
}`;

export const errorJson = `{ "error": { "code": "VALIDATION_ERROR", "message": "invalid country code: USA" } }`;

export const examplesTxt = `# 50 elite proxies in the US as JSON
curl -s "https://&lt;host&gt;/api/v1/proxies?country=US&amp;anonymity=elite"

# plain ip:port list, HTTPS-capable, fast
curl -s "https://&lt;host&gt;/api/v1/proxies?ssl=1&amp;maxLatency=500&amp;format=txt" -o socks5.txt

# CSV with all metadata
curl -s "https://&lt;host&gt;/api/v1/proxies?format=csv" -o socks5.csv

# use one (curl &ge;7.21)
curl -s --socks5-hostname "$(curl -s 'https://&lt;host&gt;/api/v1/proxies?limit=1' | jq -r '.data[0] | .ip + ":" + (.port|tostring)')" https://ifconfig.me`;

export const statsJson = `{
  "totals": { "live": 1734, "countries": 74, "sources": 9 },
  "byAnonymity": { "elite": 902, "anonymous": 611, "transparent": 140, "unknown": 81 },
  "byCountry": [{ "country": "US", "count": 233 }],
  "checksLast24h": 41208,
  "lastUpdatedAt": "2026-12-08T18:00:03.000Z",
  "version": "rXYZ"
}`;

export const sourcesJson = htmlEscape(
  `{ "data": [{ "id": "monosans", "lastStatus": "ok", "entries": 402, ... }], "meta": { "total": 15, "enabled": 10 } }`,
);

export const judgeJson = htmlEscape(`{ "ip": "...", "headers": { ... } }`);
