/* eslint-disable no-case-declarations */
import { Base64 } from 'js-base64'

// source: https://ihateregex.io/expr/ipv6/
const IPV6_REGEX =
  /^(([0-9a-fA-F]{1,4}:){7,7}[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,7}:|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})|:((:[0-9a-fA-F]{1,4}){1,7}|:)|fe80:(:[0-9a-fA-F]{0,4}){0,4}%[0-9a-zA-Z]{1,}|::(ffff(:0{1,4}){0,1}:){0,1}((25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9])\.){3,3}(25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9])|([0-9a-fA-F]{1,4}:){1,4}:((25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9])\.){3,3}(25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9]))$/

function isIPv6(ip: string): boolean {
  return IPV6_REGEX.test(ip)
}

interface Proxy {
  type: string
  name: string
  server: string
  port: number
  uuid?: string
  password?: string
  cipher?: string
  tls?: boolean
  sni?: string
  alpn?: string | string[]
  'skip-cert-verify'?: boolean
  'client-fingerprint'?: string
  'reality-opts'?: {
    'public-key'?: string
    'short-id'?: string
    '_spider-x'?: string
  }
  flow?: string
  _extra?: string
  _mode?: string
  _pqv?: string
  encryption?: string
  network?: string
  'ws-opts'?: {
    'v2ray-http-upgrade'?: boolean
    path?: string | string[]
    headers?: {
      Host?: string | string[]
    }
  }
  'grpc-opts'?: {
    'grpc-service-name'?: string
    '_grpc-type'?: string
    '_grpc-authority'?: string
  }
  'http-opts'?: {
    path?: string | string[]
    headers?: {
      Host?: string | string[]
    }
    method?: string
  }
  'xhttp-opts'?: {
    path?: string | string[]
    headers?: {
      Host?: string | string[]
    }
    method?: string
  }
  'splithttp-opts'?: {
    path?: string | string[]
    headers?: {
      Host?: string | string[]
    }
    method?: string
  }
  'h2-opts'?: {
    path?: string | string[]
    host?: string | string[]
  }
  seed?: string
  headerType?: string
  plugin?: string
  'plugin-opts'?: {
    mode?: string
    host?: string
    path?: string
    tls?: boolean
    password?: string
    version?: number
  }
  'udp-over-tcp'?: boolean
  'udp-over-tcp-version'?: number
  tfo?: boolean
  protocol?: string
  'protocol-param'?: string
  obfs?: string
  'obfs-param'?: string
  alterId?: number
  aead?: boolean
  servername?: string
  fingerprint?: string
  auth?: string
  'auth-str'?: string
  'hop-interval'?: string
  keepalive?: number
  'persistent-keepalive'?: number
  ports?: string
  'obfs-password'?: string
  'tls-fingerprint'?: string
  'fast-open'?: boolean
  up?: string
  down?: string
  _obfs?: string
  peer?: string
  token?: string
  'disable-sni'?: boolean
  'reduce-rtt'?: boolean
  'congestion-controller'?: string
  'private-key'?: string
  ip?: string
  ipv6?: string
  'public-key'?: string
  'preshared-key'?: string
  'pre-shared-key'?: string
  'allowed-ips'?: string | string[]
  reserved?: string | number[]
  subName?: string
  collectionName?: string
  id?: string
  resolved?: boolean
  'no-resolve'?: boolean
  udp?: boolean
  mode?: string
  'idle-session-check-interval'?: number | string
  'idle-session-timeout'?: number | string
  'min-idle-session'?: number | string
  'port-range'?: string
  transport?: string
  mtu?: number | string
  multiplexing?: string
  'handshake-mode'?: string
  'traffic-pattern'?: string
  username?: string
  [key: string]: unknown
}

interface TransportOpts {
  path?: string | string[]
  headers?: {
    Host?: string | string[]
  }
  'v2ray-http-upgrade'?: boolean
  'grpc-service-name'?: string
  '_grpc-type'?: string
  '_grpc-authority'?: string
  [key: string]: unknown
}

interface VmessUriPayload {
  v: string
  ps: string
  add: string
  port: string
  id?: string
  aid: string
  scy?: string
  net: string
  type: string
  tls: string
  alpn?: string
  fp?: string
  sni?: string
  udp?: boolean
  path?: string
  host?: string
}

function getTransportOpts(proxy: Proxy): TransportOpts | undefined {
  if (!proxy.network) return undefined
  const opts = proxy[`${proxy.network}-opts`]
  if (opts && typeof opts === 'object' && !Array.isArray(opts)) {
    return opts as TransportOpts
  }
  return undefined
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined
}

function firstString(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value
}

function formatQueryParam(key: string, value: string | undefined): string {
  return value ? `${key}=${encodeURIComponent(value)}` : ''
}

function formatUdpParam(udp: boolean | undefined): string {
  return udp !== undefined ? `udp=${udp ? '1' : '0'}` : ''
}

function normalizeTransportNetwork(
  proxy: Proxy,
  fallback?: string
): string | undefined {
  let net = proxy.network || fallback
  if (proxy.network === 'ws' && proxy['ws-opts']?.['v2ray-http-upgrade']) {
    net = 'httpupgrade'
  }
  return net
}

function formatGrpcParams(
  opts: TransportOpts | undefined,
  order: 'mode-authority' | 'serviceName-authority-mode'
): string {
  // https://github.com/XTLS/Xray-core/issues/91
  const mode = `&mode=${encodeURIComponent(opts?.['_grpc-type'] || 'gun')}`
  const authority = opts?.['_grpc-authority']
    ? `&authority=${encodeURIComponent(opts['_grpc-authority'])}`
    : ''
  if (order === 'mode-authority') {
    return `${mode}${authority}`
  }
  const serviceName = asString(opts?.['grpc-service-name'])
  const serviceNameParam = serviceName
    ? `&serviceName=${encodeURIComponent(serviceName)}`
    : ''
  return `${serviceNameParam}${authority}${mode}`
}

function formatTransportPathHost(opts: TransportOpts | undefined): string {
  let result = ''
  const path = firstString(opts?.path)
  if (path) {
    result += `&path=${encodeURIComponent(path)}`
  }
  const host = firstString(opts?.headers?.Host)
  if (host) {
    result += `&host=${encodeURIComponent(host)}`
  }
  return result
}

interface TlsRealityOptions {
  insecureKey: 'allowInsecure' | 'insecure'
  alpnMode: 'encoded' | 'array-raw-comma'
  gateExtraModeOnReality?: boolean
}

function extractTlsRealityParams(proxy: Proxy, options: TlsRealityOptions) {
  const realityOpts = proxy['reality-opts']
  const security = realityOpts ? 'reality' : proxy.tls ? 'tls' : 'none'
  const pbk = realityOpts
    ? formatQueryParam('pbk', realityOpts['public-key'])
    : ''
  const sid = realityOpts
    ? formatQueryParam('sid', realityOpts['short-id'])
    : ''
  const spx = realityOpts
    ? formatQueryParam('spx', realityOpts['_spider-x'])
    : ''
  let alpn = ''
  if (options.alpnMode === 'array-raw-comma') {
    if (proxy.alpn && Array.isArray(proxy.alpn)) {
      alpn = `alpn=${proxy.alpn.map(encodeURIComponent).join(',')}`
    }
  } else if (proxy.alpn) {
    alpn = formatQueryParam(
      'alpn',
      Array.isArray(proxy.alpn) ? proxy.alpn.join(',') : proxy.alpn
    )
  }
  const includeExtraMode =
    !options.gateExtraModeOnReality || Boolean(realityOpts)
  return {
    security,
    pbk,
    sid,
    spx,
    alpn,
    insecure: proxy['skip-cert-verify'] ? `${options.insecureKey}=1` : '',
    sni: formatQueryParam('sni', proxy.sni),
    fp: formatQueryParam('fp', proxy['client-fingerprint']),
    mode: includeExtraMode ? formatQueryParam('mode', proxy._mode) : '',
    extra: includeExtraMode ? formatQueryParam('extra', proxy._extra) : '',
  }
}

interface CollectProxyQueryParamsOptions {
  excludeKeys: string[]
  normalizeKey: (key: string) => string
  alpnFirstElement?: boolean
  skipCertVerifyParam?: string
  fastOpenParam?: string
  booleanFlagKeys?: string[]
  rawKeyMap?: Record<string, string>
}

function collectProxyQueryParams(
  proxy: Proxy,
  options: CollectProxyQueryParamsOptions
): string[] {
  const params: string[] = []
  Object.keys(proxy).forEach((key) => {
    if (options.excludeKeys.includes(key)) {
      return
    }
    if (options.alpnFirstElement && key === 'alpn') {
      const val = proxy.alpn
      if (val) {
        params.push(
          `${options.normalizeKey(key)}=${encodeURIComponent(
            String(firstString(val))
          )}`
        )
      }
      return
    }
    if (options.skipCertVerifyParam && key === 'skip-cert-verify') {
      if (proxy[key]) {
        params.push(options.skipCertVerifyParam)
      }
      return
    }
    if (options.fastOpenParam && ['tfo', 'fast-open'].includes(key)) {
      if (proxy[key] && !params.includes(options.fastOpenParam)) {
        params.push(options.fastOpenParam)
      }
      return
    }
    if (options.booleanFlagKeys?.includes(key)) {
      if (proxy[key]) {
        params.push(`${options.normalizeKey(key)}=1`)
      }
      return
    }
    if (options.rawKeyMap && key in options.rawKeyMap) {
      params.push(`${options.rawKeyMap[key]}=${proxy[key]}`)
      return
    }
    if (key === 'udp') {
      const udpParam = formatUdpParam(proxy.udp)
      if (udpParam) {
        params.push(udpParam)
      }
      return
    }
    if (proxy[key] && !/^_/i.test(key)) {
      params.push(
        `${options.normalizeKey(key)}=${encodeURIComponent(String(proxy[key]))}`
      )
    }
  })
  return params
}

interface Producer {
  type: string
  produce: (proxy: Proxy) => string
}

function vless(proxy: Proxy): string {
  const tls = extractTlsRealityParams(proxy, {
    insecureKey: 'allowInsecure',
    alpnMode: 'encoded',
  })
  const vlessType =
    proxy.network === 'splithttp' ? 'xhttp' : normalizeTransportNetwork(proxy)
  const vlessTransportOpts = getTransportOpts(proxy)
  let vlessTransport = `&type=${encodeURIComponent(vlessType || '')}`
  if (proxy.network === 'grpc') {
    vlessTransport += formatGrpcParams(vlessTransportOpts, 'mode-authority')
  }
  if (
    ['splithttp', 'xhttp'].includes(proxy.network || '') &&
    proxy.mode !== undefined
  ) {
    vlessTransport += `&mode=${encodeURIComponent(proxy.mode) || 'auto'}`
  }
  vlessTransport += formatTransportPathHost(vlessTransportOpts)
  const vlessTransportServiceName = asString(
    vlessTransportOpts?.[`${proxy.network}-service-name`]
  )
  if (vlessTransportServiceName) {
    vlessTransport += `&serviceName=${encodeURIComponent(
      vlessTransportServiceName
    )}`
  }
  if (proxy.network === 'kcp') {
    if (proxy.seed) {
      vlessTransport += `&seed=${encodeURIComponent(proxy.seed)}`
    }
    if (proxy.headerType) {
      vlessTransport += `&headerType=${encodeURIComponent(proxy.headerType)}`
    }
  }

  const trailing = [
    tls.alpn,
    tls.insecure,
    tls.sni,
    tls.fp,
    formatQueryParam('flow', proxy.flow),
    tls.sid,
    tls.spx,
    tls.pbk,
    tls.mode,
    tls.extra,
    formatQueryParam('pqv', proxy._pqv),
    formatQueryParam('encryption', proxy.encryption),
    formatUdpParam(proxy.udp),
  ].filter(Boolean)
  const trailingQuery = trailing.length > 0 ? `&${trailing.join('&')}` : ''

  return `vless://${proxy.uuid}@${proxy.server}:${
    proxy.port
  }?security=${encodeURIComponent(
    tls.security
  )}${vlessTransport}${trailingQuery}#${encodeURIComponent(proxy.name)}`
}

export default function URI_Producer(): Producer {
  const type = 'SINGLE'
  const produce = (proxy: Proxy): string => {
    let result = ''
    delete proxy.subName
    delete proxy.collectionName
    delete proxy.id
    delete proxy.resolved
    delete proxy['no-resolve']

    // 将 servername 转换为 sni
    if (proxy.servername && !proxy.sni) {
      proxy.sni = proxy.servername
    }

    for (const key in proxy) {
      if (proxy[key] == null) {
        delete proxy[key]
      }
    }
    if (
      ['trojan', 'tuic', 'hysteria', 'hysteria2', 'juicity'].includes(
        proxy.type
      ) &&
      proxy.tls === false
    ) {
      delete proxy.tls
    }
    if (
      !['vmess'].includes(proxy.type) &&
      proxy.server &&
      isIPv6(proxy.server)
    ) {
      proxy.server = `[${proxy.server}]`
    }
    switch (proxy.type) {
      case 'socks5':
        const socks5Udp = formatUdpParam(proxy.udp)
        const socks5Params = socks5Udp ? `?${socks5Udp}` : ''
        result = `socks://${encodeURIComponent(
          Base64.encode(`${proxy.username ?? ''}:${proxy.password ?? ''}`)
        )}@${proxy.server}:${proxy.port}${socks5Params}#${encodeURIComponent(proxy.name)}`
        break
      case 'ss':
        const userinfo = `${proxy.cipher}:${proxy.password}`
        // result = `ss://${
        //     proxy.cipher?.startsWith('2022-blake3-')
        //         ? `${encodeURIComponent(
        //               proxy.cipher,
        //           )}:${encodeURIComponent(proxy.password || '')}` : Base64.encode(userinfo)
        // }@${proxy.server}:${proxy.port}${proxy.plugin ? '/' : ''}`;
        result = `ss://${Base64.encode(
          userinfo
        )}@${proxy.server}:${proxy.port}${proxy.plugin ? '/' : ''}`
        if (proxy.plugin) {
          result += '?plugin='
          const opts = proxy['plugin-opts']
          switch (proxy.plugin) {
            case 'obfs':
              result += encodeURIComponent(
                `simple-obfs;obfs=${opts?.mode}${
                  opts?.host ? ';obfs-host=' + opts.host : ''
                }`
              )
              break
            case 'v2ray-plugin':
              result += encodeURIComponent(
                `v2ray-plugin;obfs=${opts?.mode}${
                  opts?.host ? ';obfs-host' + opts.host : ''
                }${opts?.tls ? ';tls' : ''}`
              )
              break
            case 'shadow-tls':
              result += encodeURIComponent(
                `shadow-tls;host=${opts?.host};password=${opts?.password};version=${opts?.version}`
              )
              break
            default:
              throw new Error(`Unsupported plugin option: ${proxy.plugin}`)
          }
        }
        if (proxy['udp-over-tcp']) {
          result = `${result}${proxy.plugin ? '&' : '?'}uot=1`
        }
        if (proxy.tfo) {
          result = `${result}${
            proxy.plugin || proxy['udp-over-tcp'] ? '&' : '?'
          }tfo=1`
        }
        // UDP
        const ssUdp = formatUdpParam(proxy.udp)
        if (ssUdp) {
          const hasParams = proxy.plugin || proxy['udp-over-tcp'] || proxy.tfo
          result = `${result}${hasParams ? '&' : '?'}${ssUdp}`
        }
        result += `#${encodeURIComponent(proxy.name)}`
        break
      case 'ssr':
        result = `${proxy.server}:${proxy.port}:${proxy.protocol}:${
          proxy.cipher
        }:${proxy.obfs}:${Base64.encode(proxy.password || '')}/`
        result += `?remarks=${Base64.encode(proxy.name)}${
          proxy['obfs-param']
            ? '&obfsparam=' + Base64.encode(proxy['obfs-param'])
            : ''
        }${
          proxy['protocol-param']
            ? '&protocolparam=' + Base64.encode(proxy['protocol-param'])
            : ''
        }`
        result = 'ssr://' + Base64.encode(result)
        break
      case 'vmess':
        // V2RayN URI format
        let type = ''
        let net = normalizeTransportNetwork(proxy, 'tcp') || 'tcp'
        if (proxy.network === 'http') {
          net = 'tcp'
          type = 'http'
        }
        const vmessResult: VmessUriPayload = {
          v: '2',
          ps: proxy.name,
          add: proxy.server,
          port: `${proxy.port}`,
          id: proxy.uuid,
          aid: `${proxy.alterId || 0}`,
          scy: proxy.cipher,
          net,
          type,
          tls: proxy.tls ? 'tls' : '',
          alpn: Array.isArray(proxy.alpn) ? proxy.alpn.join(',') : proxy.alpn,
          fp: proxy['client-fingerprint'],
        }
        if (proxy.tls && proxy.sni) {
          vmessResult.sni = proxy.sni
        }
        // UDP
        if (proxy.udp !== undefined) {
          vmessResult.udp = proxy.udp
        }
        // obfs
        if (proxy.network) {
          const vmessTransportOpts = getTransportOpts(proxy)
          const vmessTransportPath = vmessTransportOpts?.path
          const vmessTransportHost = vmessTransportOpts?.headers?.Host

          if (['grpc'].includes(proxy.network)) {
            vmessResult.path = vmessTransportOpts?.['grpc-service-name']
            // https://github.com/XTLS/Xray-core/issues/91
            vmessResult.type = vmessTransportOpts?.['_grpc-type'] || 'gun'
            vmessResult.host = vmessTransportOpts?.['_grpc-authority']
          } else if (['kcp', 'quic'].includes(proxy.network)) {
            // https://github.com/XTLS/Xray-core/issues/91
            vmessResult.type =
              asString(vmessTransportOpts?.[`_${proxy.network}-type`]) || 'none'
            vmessResult.host = asString(
              vmessTransportOpts?.[`_${proxy.network}-host`]
            )
            vmessResult.path = asString(
              vmessTransportOpts?.[`_${proxy.network}-path`]
            )
          } else {
            const vmessPath = firstString(vmessTransportPath)
            if (vmessPath) {
              vmessResult.path = vmessPath
            }
            const vmessHost = firstString(vmessTransportHost)
            if (vmessHost) {
              vmessResult.host = vmessHost
            }
          }
        }
        result = 'vmess://' + Base64.encode(JSON.stringify(vmessResult))
        break
      case 'vless':
        result = vless(proxy)
        break
      case 'trojan':
        let trojanTransport = ''
        if (proxy.network) {
          const trojanType = normalizeTransportNetwork(proxy) || ''
          const trojanTransportOpts = getTransportOpts(proxy)
          trojanTransport = `&type=${encodeURIComponent(trojanType)}`
          if (proxy.network === 'grpc') {
            trojanTransport += formatGrpcParams(
              trojanTransportOpts,
              'serviceName-authority-mode'
            )
          }
          trojanTransport += formatTransportPathHost(trojanTransportOpts)
        }
        const trojanTls = extractTlsRealityParams(proxy, {
          insecureKey: 'allowInsecure',
          alpnMode: 'encoded',
          gateExtraModeOnReality: true,
        })
        const trojanTrailing = [
          trojanTls.alpn,
          trojanTls.fp,
          `security=${trojanTls.security}`,
          trojanTls.sid,
          trojanTls.pbk,
          trojanTls.spx,
          trojanTls.mode,
          trojanTls.extra,
          formatUdpParam(proxy.udp),
        ].filter(Boolean)

        result = `trojan://${proxy.password}@${proxy.server}:${
          proxy.port
        }?sni=${encodeURIComponent(proxy.sni || proxy.server)}${
          trojanTls.insecure ? `&${trojanTls.insecure}` : ''
        }${trojanTransport}&${trojanTrailing.join('&')}#${encodeURIComponent(
          proxy.name
        )}`
        break
      case 'hysteria2':
        const hysteria2params: string[] = []
        if (proxy['hop-interval']) {
          hysteria2params.push(`hop-interval=${proxy['hop-interval']}`)
        }
        if (proxy['keepalive']) {
          hysteria2params.push(`keepalive=${proxy['keepalive']}`)
        }
        if (proxy['skip-cert-verify']) {
          hysteria2params.push(`insecure=1`)
        }
        if (proxy.obfs) {
          hysteria2params.push(`obfs=${encodeURIComponent(proxy.obfs)}`)
          if (proxy['obfs-password']) {
            hysteria2params.push(
              `obfs-password=${encodeURIComponent(proxy['obfs-password'])}`
            )
          }
        }
        if (proxy.sni) {
          hysteria2params.push(`sni=${encodeURIComponent(proxy.sni)}`)
        }
        if (proxy.ports) {
          hysteria2params.push(`mport=${proxy.ports}`)
        }
        if (proxy['tls-fingerprint']) {
          hysteria2params.push(
            `pinSHA256=${encodeURIComponent(proxy['tls-fingerprint'])}`
          )
        }
        if (proxy.tfo) {
          hysteria2params.push(`fastopen=1`)
        }
        // UDP
        const hysteria2Udp = formatUdpParam(proxy.udp)
        if (hysteria2Udp) {
          hysteria2params.push(hysteria2Udp)
        }
        result = `hysteria2://${encodeURIComponent(proxy.password || '')}@${
          proxy.server
        }:${proxy.port}?${hysteria2params.join(
          '&'
        )}#${encodeURIComponent(proxy.name)}`
        break
      case 'hysteria':
        const hysteriaParams = collectProxyQueryParams(proxy, {
          excludeKeys: ['name', 'type', 'server', 'port'],
          normalizeKey: (key) => key.replace(/-/, '_'),
          alpnFirstElement: true,
          skipCertVerifyParam: 'insecure=1',
          fastOpenParam: 'fastopen=1',
          rawKeyMap: {
            ports: 'mport',
            'auth-str': 'auth',
            up: 'upmbps',
            down: 'downmbps',
            _obfs: 'obfs',
            obfs: 'obfsParam',
            sni: 'peer',
          },
        })

        result = `hysteria://${proxy.server}:${
          proxy.port
        }?${hysteriaParams.join('&')}#${encodeURIComponent(proxy.name)}`
        break

      case 'tuic':
        if (!proxy.token || proxy.token.length === 0) {
          const tuicParams = collectProxyQueryParams(proxy, {
            excludeKeys: [
              'name',
              'type',
              'uuid',
              'password',
              'server',
              'port',
              'tls',
            ],
            normalizeKey: (key) => key.replace(/-/g, '_'),
            alpnFirstElement: true,
            skipCertVerifyParam: 'allow_insecure=1',
            fastOpenParam: 'fast_open=1',
            booleanFlagKeys: ['disable-sni', 'reduce-rtt'],
            rawKeyMap: {
              'congestion-controller': 'congestion_control',
            },
          })

          result = `tuic://${encodeURIComponent(
            proxy.uuid || ''
          )}:${encodeURIComponent(proxy.password || '')}@${proxy.server}:${
            proxy.port
          }?${tuicParams.join('&')}#${encodeURIComponent(proxy.name)}`
        }
        break
      case 'anytls':
        // 参考 hysteria2 的实现方式，构建 anytls URL
        const anytlsTls = extractTlsRealityParams(proxy, {
          insecureKey: 'insecure',
          alpnMode: 'array-raw-comma',
        })
        const anytlsParams = [
          anytlsTls.insecure,
          anytlsTls.sni,
          anytlsTls.fp,
          // REALITY：不带这三个参数，复制出去的链接导入后就退化成普通 AnyTLS。
          // 与后端 proxyparser 的 encodeAnyTLS 保持一致。
          ...(proxy['reality-opts']
            ? ['security=reality', anytlsTls.pbk, anytlsTls.sid]
            : []),
          anytlsTls.alpn,
          formatUdpParam(proxy.udp),
          // idle session 相关参数（anytls 特有）
          proxy['idle-session-check-interval']
            ? `idleSessionCheckInterval=${proxy['idle-session-check-interval']}`
            : '',
          proxy['idle-session-timeout']
            ? `idleSessionTimeout=${proxy['idle-session-timeout']}`
            : '',
          proxy['min-idle-session']
            ? `minIdleSession=${proxy['min-idle-session']}`
            : '',
        ].filter(Boolean)

        // 构建 URL: anytls://password@server:port/?params#name
        result = `anytls://${encodeURIComponent(proxy.password || '')}@${
          proxy.server
        }:${proxy.port}${anytlsParams.length > 0 ? '/?' + anytlsParams.join('&') : ''}#${encodeURIComponent(proxy.name)}`
        break
      case 'mieru':
        // mieru 官方「简单分享链接」,与后端 proxyparser 的 encodeMieru 保持一致(#129):
        //   mierus://用户名:密码@服务器?profile=..&port=..&protocol=..[&mtu=..&multiplexing=..&handshake-mode=..&traffic-pattern=..]
        // 官方客户端可直接导入;port 可为端口范围。
        const mieruParams: string[] = []
        mieruParams.push(
          `profile=${encodeURIComponent(proxy.name || 'default')}`
        )
        mieruParams.push(`port=${proxy['port-range'] || proxy.port}`)
        mieruParams.push(
          `protocol=${String(proxy.transport || 'TCP').toUpperCase() === 'UDP' ? 'UDP' : 'TCP'}`
        )
        if (proxy.mtu) {
          mieruParams.push(`mtu=${proxy.mtu}`)
        }
        if (proxy.multiplexing) {
          mieruParams.push(
            `multiplexing=${encodeURIComponent(proxy.multiplexing)}`
          )
        }
        if (proxy['handshake-mode']) {
          mieruParams.push(
            `handshake-mode=${encodeURIComponent(proxy['handshake-mode'])}`
          )
        }
        if (proxy['traffic-pattern']) {
          mieruParams.push(
            `traffic-pattern=${encodeURIComponent(proxy['traffic-pattern'])}`
          )
        }
        result = `mierus://${encodeURIComponent(proxy.username || '')}:${encodeURIComponent(
          proxy.password || ''
        )}@${proxy.server}?${mieruParams.join('&')}`
        break
      case 'wireguard':
        const wireguardParams = collectProxyQueryParams(proxy, {
          excludeKeys: [
            'name',
            'type',
            'server',
            'port',
            'ip',
            'ipv6',
            'private-key',
          ],
          normalizeKey: (key) => key,
          rawKeyMap: {
            'public-key': 'publickey',
          },
        })
        if (proxy.ip && proxy.ipv6) {
          wireguardParams.push(`address=${proxy.ip}/32,${proxy.ipv6}/128`)
        } else if (proxy.ip) {
          wireguardParams.push(`address=${proxy.ip}/32`)
        } else if (proxy.ipv6) {
          wireguardParams.push(`address=${proxy.ipv6}/128`)
        }
        result = `wireguard://${encodeURIComponent(
          proxy['private-key'] || ''
        )}@${proxy.server}:${proxy.port}/?${wireguardParams.join(
          '&'
        )}#${encodeURIComponent(proxy.name)}`
        break
    }
    return result
  }
  return { type, produce }
}
