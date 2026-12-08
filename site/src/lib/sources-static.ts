/** Static copy of the worker's source registry (attribution + /api/v1/sources). */

export interface StaticSource {
  id: string;
  name: string;
  credit: string;
  url: string;
  license: string;
  enabled: boolean;
}

export const STATIC_SOURCES: StaticSource[] = [
  { id: 'proxifly', name: 'Proxifly free-proxy-list', credit: 'github.com/Proxifly/free-proxy-list', url: 'https://github.com/Proxifly/free-proxy-list', license: 'GPL-3.0 (data attribution)', enabled: true },
  { id: 'hookzof', name: 'hookzof SOCKS5 list', credit: 'github.com/hookzof/socks5_list', url: 'https://github.com/hookzof/socks5_list', license: 'none', enabled: true },
  { id: 'thespeedx', name: 'TheSpeedX proxy list', credit: 'github.com/TheSpeedX/PROXY-List', url: 'https://github.com/TheSpeedX/PROXY-List', license: 'unverified', enabled: true },
  { id: 'monosans', name: 'monosans proxy-list', credit: 'github.com/monosans/proxy-list', url: 'https://github.com/monosans/proxy-list', license: 'MIT', enabled: true },
  { id: 'databay', name: 'databay-labs free-proxy-list', credit: 'github.com/databay-labs/free-proxy-list', url: 'https://github.com/databay-labs/free-proxy-list', license: 'unverified', enabled: true },
  { id: 'proxyfree', name: 'proxy-free free-proxy-list', credit: 'github.com/proxy-free/free-proxy-list', url: 'https://github.com/proxy-free/free-proxy-list', license: 'unverified', enabled: true },
  { id: 'iplocate', name: 'iplocate free-proxy-list', credit: 'github.com/iplocate/free-proxy-list', url: 'https://github.com/iplocate/free-proxy-list', license: 'unverified', enabled: true },
  { id: 'vpslab', name: 'VPSLab free proxy list', credit: 'github.com/VPSLabCloud/VPSLab-Free-Proxy-List', url: 'https://github.com/VPSLabCloud/VPSLab-Free-Proxy-List', license: 'unverified', enabled: true },
  { id: 'proxyscrape', name: 'ProxyScrape free list mirror', credit: 'github.com/ProxyScrape/free-proxy-list', url: 'https://github.com/ProxyScrape/free-proxy-list', license: 'MIT', enabled: true },
  { id: 'geonode', name: 'Geonode free proxy API', credit: 'geonode.com/free-proxy-list', url: 'https://geonode.com/free-proxy-list', license: 'free API, no key', enabled: true },
  { id: 'openproxyhub', name: 'openproxyhub proxy exports', credit: 'github.com/openproxyhub/proxy-exports', url: 'https://github.com/openproxyhub/proxy-exports', license: 'unverified', enabled: false },
  { id: 'roosterkid', name: 'roosterkid openproxylist', credit: 'github.com/roosterkid/openproxylist', url: 'https://github.com/roosterkid/openproxylist', license: 'none', enabled: false },
  { id: 'hideip', name: 'hideip.me', credit: 'github.com/zloi-user/hideip.me', url: 'https://github.com/zloi-user/hideip.me', license: 'none', enabled: false },
  { id: 'mmpx12', name: 'mmpx12 proxy-list', credit: 'github.com/mmpx12/proxy-list', url: 'https://github.com/mmpx12/proxy-list', license: 'none', enabled: false },
  { id: 'vakhov', name: 'vakhov fresh-proxy-list', credit: 'github.com/vakhov/fresh-proxy-list', url: 'https://github.com/vakhov/fresh-proxy-list', license: 'MIT', enabled: false },
];
