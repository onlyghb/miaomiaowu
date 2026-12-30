import { Base64 } from 'js-base64'
import { describe, expect, it } from 'vitest'
import URI_Producer from './uri'

const produce = (
  proxy: Parameters<ReturnType<typeof URI_Producer>['produce']>[0]
) => URI_Producer().produce(proxy)

describe('URI_Producer characterization tests', () => {
  it('exposes SINGLE producer contract', () => {
    const producer = URI_Producer()
    expect(producer.type).toBe('SINGLE')
    expect(typeof producer.produce).toBe('function')
  })

  describe('pre-dispatch normalization', () => {
    it('strips metadata and null/undefined properties, maps servername to sni, and brackets IPv6 for non-vmess', () => {
      const uri = produce({
        type: 'vless',
        name: 'IPv6 Node',
        server: '2001:db8::1',
        port: 443,
        uuid: '11111111-1111-1111-1111-111111111111',
        tls: true,
        servername: 'fallback.example.com',
        network: 'tcp',
        subName: 'sub',
        collectionName: 'col',
        id: 'node-1',
        resolved: true,
        'no-resolve': true,
        flow: undefined,
      })

      expect(uri).toBe(
        'vless://11111111-1111-1111-1111-111111111111@[2001:db8::1]:443?security=tls&type=tcp&sni=fallback.example.com#IPv6%20Node'
      )
    })

    it('keeps explicit sni over servername', () => {
      const uri = produce({
        type: 'vless',
        name: 'SNI Priority',
        server: 'example.com',
        port: 443,
        uuid: 'uuid-1',
        tls: true,
        sni: 'primary.example.com',
        servername: 'secondary.example.com',
        network: 'tcp',
      })

      expect(uri).toBe(
        'vless://uuid-1@example.com:443?security=tls&type=tcp&sni=primary.example.com#SNI%20Priority'
      )
    })

    it('does not bracket IPv6 addresses for vmess', () => {
      const uri = produce({
        type: 'vmess',
        name: 'VMess IPv6',
        server: '2001:db8::2',
        port: 443,
        uuid: 'uuid-vmess',
        cipher: 'auto',
      })

      const decoded = JSON.parse(Base64.decode(uri.replace('vmess://', '')))
      expect(decoded.add).toBe('2001:db8::2')
    })

    it('deletes tls=false for trojan, tuic, hysteria, hysteria2', () => {
      const uri = produce({
        type: 'trojan',
        name: 'NoTLS',
        server: 'example.com',
        port: 443,
        password: 'secret',
        tls: false,
      })

      expect(uri).toBe(
        'trojan://secret@example.com:443?sni=example.com&security=none#NoTLS'
      )
    })
  })

  describe('socks5', () => {
    it('encodes credentials and udp=1|0|omitted', () => {
      expect(
        produce({
          type: 'socks5',
          name: 'Socks Basic',
          server: '1.2.3.4',
          port: 1080,
          username: 'alice',
          password: 'p@ss',
        })
      ).toBe(
        `socks://${encodeURIComponent(Base64.encode('alice:p@ss'))}@1.2.3.4:1080#Socks%20Basic`
      )

      expect(
        produce({
          type: 'socks5',
          name: 'Socks UDP On',
          server: '1.2.3.4',
          port: 1080,
          udp: true,
        })
      ).toBe(
        `socks://${encodeURIComponent(Base64.encode(':'))}@1.2.3.4:1080?udp=1#Socks%20UDP%20On`
      )

      expect(
        produce({
          type: 'socks5',
          name: 'Socks UDP Off',
          server: '1.2.3.4',
          port: 1080,
          udp: false,
        })
      ).toBe(
        `socks://${encodeURIComponent(Base64.encode(':'))}@1.2.3.4:1080?udp=0#Socks%20UDP%20Off`
      )
    })
  })

  describe('ss', () => {
    it('encodes plain ss and udp/uot/tfo query separator combinations', () => {
      const userinfo = Base64.encode('aes-256-gcm:pass123')

      expect(
        produce({
          type: 'ss',
          name: 'SS Plain',
          server: 'ss.example.com',
          port: 8388,
          cipher: 'aes-256-gcm',
          password: 'pass123',
        })
      ).toBe(`ss://${userinfo}@ss.example.com:8388#SS%20Plain`)

      expect(
        produce({
          type: 'ss',
          name: 'SS UDP Only',
          server: 'ss.example.com',
          port: 8388,
          cipher: 'aes-256-gcm',
          password: 'pass123',
          udp: false,
        })
      ).toBe(`ss://${userinfo}@ss.example.com:8388?udp=0#SS%20UDP%20Only`)

      expect(
        produce({
          type: 'ss',
          name: 'SS Flags',
          server: 'ss.example.com',
          port: 8388,
          cipher: 'aes-256-gcm',
          password: 'pass123',
          'udp-over-tcp': true,
          tfo: true,
          udp: true,
        })
      ).toBe(
        `ss://${userinfo}@ss.example.com:8388?uot=1&tfo=1&udp=1#SS%20Flags`
      )
    })

    it('encodes obfs, v2ray-plugin, and shadow-tls plugins and throws on unsupported plugin', () => {
      const userinfo = Base64.encode('chacha20-ietf-poly1305:pw')

      expect(
        produce({
          type: 'ss',
          name: 'SS Obfs',
          server: 'ss.example.com',
          port: 443,
          cipher: 'chacha20-ietf-poly1305',
          password: 'pw',
          plugin: 'obfs',
          'plugin-opts': { mode: 'tls', host: 'cdn.example.com' },
          udp: true,
        })
      ).toBe(
        `ss://${userinfo}@ss.example.com:443/?plugin=${encodeURIComponent(
          'simple-obfs;obfs=tls;obfs-host=cdn.example.com'
        )}&udp=1#SS%20Obfs`
      )

      expect(
        produce({
          type: 'ss',
          name: 'SS V2Ray',
          server: 'ss.example.com',
          port: 443,
          cipher: 'chacha20-ietf-poly1305',
          password: 'pw',
          plugin: 'v2ray-plugin',
          'plugin-opts': {
            mode: 'websocket',
            host: 'ws.example.com',
            tls: true,
          },
        })
      ).toBe(
        `ss://${userinfo}@ss.example.com:443/?plugin=${encodeURIComponent(
          'v2ray-plugin;obfs=websocket;obfs-hostws.example.com;tls'
        )}#SS%20V2Ray`
      )

      expect(
        produce({
          type: 'ss',
          name: 'SS ShadowTLS',
          server: 'ss.example.com',
          port: 443,
          cipher: 'chacha20-ietf-poly1305',
          password: 'pw',
          plugin: 'shadow-tls',
          'plugin-opts': {
            host: 'tls.example.com',
            password: 'spw',
            version: 3,
          },
        })
      ).toBe(
        `ss://${userinfo}@ss.example.com:443/?plugin=${encodeURIComponent(
          'shadow-tls;host=tls.example.com;password=spw;version=3'
        )}#SS%20ShadowTLS`
      )

      expect(() =>
        produce({
          type: 'ss',
          name: 'SS Bad',
          server: 'ss.example.com',
          port: 443,
          cipher: 'aes-128-gcm',
          password: 'pw',
          plugin: 'unknown-plugin',
        })
      ).toThrow('Unsupported plugin option: unknown-plugin')
    })
  })

  describe('ssr', () => {
    it('encodes ssr with optional obfs-param and protocol-param', () => {
      const expected =
        'ssr://' +
        Base64.encode(
          `ssr.example.com:8388:auth_aes128_md5:aes-256-cfb:tls1.2_ticket_auth:${Base64.encode(
            'ssrpass'
          )}/?remarks=${Base64.encode('SSR Node')}&obfsparam=${Base64.encode(
            'obfs.host'
          )}&protocolparam=${Base64.encode('proto:param')}`
        )

      expect(
        produce({
          type: 'ssr',
          name: 'SSR Node',
          server: 'ssr.example.com',
          port: 8388,
          protocol: 'auth_aes128_md5',
          cipher: 'aes-256-cfb',
          obfs: 'tls1.2_ticket_auth',
          password: 'ssrpass',
          'obfs-param': 'obfs.host',
          'protocol-param': 'proto:param',
        })
      ).toBe(expected)
    })
  })

  describe('vmess', () => {
    it('encodes ws with v2ray-http-upgrade and array path/Host unwrapping', () => {
      const uri = produce({
        type: 'vmess',
        name: 'VMess WS Upgrade',
        server: 'vmess.example.com',
        port: 443,
        uuid: 'uuid-1234',
        alterId: 0,
        cipher: 'auto',
        tls: true,
        sni: 'sni.example.com',
        alpn: ['h2', 'http/1.1'],
        'client-fingerprint': 'chrome',
        udp: true,
        network: 'ws',
        'ws-opts': {
          'v2ray-http-upgrade': true,
          path: ['/ws1', '/ws2'],
          headers: { Host: ['host1.example.com', 'host2.example.com'] },
        },
      })

      expect(uri).toBe(
        'vmess://' +
          Base64.encode(
            JSON.stringify({
              v: '2',
              ps: 'VMess WS Upgrade',
              add: 'vmess.example.com',
              port: '443',
              id: 'uuid-1234',
              aid: '0',
              scy: 'auto',
              net: 'httpupgrade',
              type: '',
              tls: 'tls',
              alpn: 'h2,http/1.1',
              fp: 'chrome',
              sni: 'sni.example.com',
              udp: true,
              path: '/ws1',
              host: 'host1.example.com',
            })
          )
      )
    })

    it('encodes http, grpc, and kcp transports', () => {
      const httpUri = produce({
        type: 'vmess',
        name: 'VMess HTTP',
        server: 'vmess.example.com',
        port: 80,
        uuid: 'uuid-http',
        cipher: 'none',
        network: 'http',
        'http-opts': {
          path: '/api',
          headers: { Host: 'api.example.com' },
        },
      })
      expect(
        JSON.parse(Base64.decode(httpUri.replace('vmess://', '')))
      ).toEqual({
        v: '2',
        ps: 'VMess HTTP',
        add: 'vmess.example.com',
        port: '80',
        id: 'uuid-http',
        aid: '0',
        scy: 'none',
        net: 'tcp',
        type: 'http',
        tls: '',
        path: '/api',
        host: 'api.example.com',
      })

      const grpcUri = produce({
        type: 'vmess',
        name: 'VMess gRPC',
        server: 'vmess.example.com',
        port: 443,
        uuid: 'uuid-grpc',
        cipher: 'auto',
        network: 'grpc',
        'grpc-opts': {
          'grpc-service-name': 'my-grpc',
          '_grpc-authority': 'auth.example.com',
        },
      })
      expect(
        JSON.parse(Base64.decode(grpcUri.replace('vmess://', '')))
      ).toEqual({
        v: '2',
        ps: 'VMess gRPC',
        add: 'vmess.example.com',
        port: '443',
        id: 'uuid-grpc',
        aid: '0',
        scy: 'auto',
        net: 'grpc',
        type: 'gun',
        tls: '',
        path: 'my-grpc',
        host: 'auth.example.com',
      })

      const kcpUri = produce({
        type: 'vmess',
        name: 'VMess KCP',
        server: 'vmess.example.com',
        port: 10000,
        uuid: 'uuid-kcp',
        cipher: 'auto',
        network: 'kcp',
        'kcp-opts': {
          '_kcp-type': 'srtp',
          '_kcp-host': 'kcp.host',
          '_kcp-path': 'kcp-seed',
        },
      })
      expect(JSON.parse(Base64.decode(kcpUri.replace('vmess://', '')))).toEqual(
        {
          v: '2',
          ps: 'VMess KCP',
          add: 'vmess.example.com',
          port: '10000',
          id: 'uuid-kcp',
          aid: '0',
          scy: 'auto',
          net: 'kcp',
          type: 'srtp',
          tls: '',
          host: 'kcp.host',
          path: 'kcp-seed',
        }
      )
    })
  })

  describe('vless', () => {
    it('preserves REALITY sid/spx/pbk ordering, unconditional _mode/_extra, allowInsecure=1, and udp=1', () => {
      const uri = produce({
        type: 'vless',
        name: 'VLESS Reality',
        server: 'vless.example.com',
        port: 443,
        uuid: 'uuid-vless',
        network: 'tcp',
        'reality-opts': {
          'public-key': 'pub+key/=',
          'short-id': 'abcd1234',
          '_spider-x': '/spider',
        },
        alpn: ['h2', 'http/1.1'],
        'skip-cert-verify': true,
        sni: 'sni.example.com',
        'client-fingerprint': 'chrome',
        flow: 'xtls-rprx-vision',
        _mode: 'packet-up',
        _extra: '{"x":1}',
        _pqv: 'pqv-val',
        encryption: 'none',
        udp: true,
      })

      expect(uri).toBe(
        'vless://uuid-vless@vless.example.com:443?security=reality&type=tcp&alpn=h2%2Chttp%2F1.1&allowInsecure=1&sni=sni.example.com&fp=chrome&flow=xtls-rprx-vision&sid=abcd1234&spx=%2Fspider&pbk=pub%2Bkey%2F%3D&mode=packet-up&extra=%7B%22x%22%3A1%7D&pqv=pqv-val&encryption=none&udp=1#VLESS%20Reality'
      )
    })

    it('emits _mode and _extra unconditionally even without reality-opts', () => {
      const uri = produce({
        type: 'vless',
        name: 'VLESS Plain',
        server: 'vless.example.com',
        port: 80,
        uuid: 'uuid-plain',
        _mode: 'stream-one',
        _extra: 'extra-data',
        udp: false,
      })

      expect(uri).toBe(
        'vless://uuid-plain@vless.example.com:80?security=none&type=&mode=stream-one&extra=extra-data&udp=0#VLESS%20Plain'
      )
    })

    it('normalizes ws v2ray-http-upgrade to httpupgrade and unwraps array path/Host', () => {
      const uri = produce({
        type: 'vless',
        name: 'VLESS WS',
        server: 'vless.example.com',
        port: 443,
        uuid: 'uuid-ws',
        tls: true,
        network: 'ws',
        'ws-opts': {
          'v2ray-http-upgrade': true,
          path: ['/first', '/second'],
          headers: { Host: ['a.example.com', 'b.example.com'] },
        },
      })

      expect(uri).toBe(
        'vless://uuid-ws@vless.example.com:443?security=tls&type=httpupgrade&path=%2Ffirst&host=a.example.com#VLESS%20WS'
      )
    })

    it('preserves grpc order (mode -> authority -> path -> host -> serviceName) with default gun mode', () => {
      const grpcOpts = {
        'grpc-service-name': 'svc/name',
        '_grpc-authority': 'auth.example.com',
        path: '/p',
        headers: { Host: 'h.example.com' },
      }
      const uri = produce({
        type: 'vless',
        name: 'VLESS gRPC',
        server: 'vless.example.com',
        port: 443,
        uuid: 'uuid-grpc',
        tls: true,
        network: 'grpc',
        'grpc-opts': grpcOpts,
      })

      expect(uri).toBe(
        'vless://uuid-grpc@vless.example.com:443?security=tls&type=grpc&mode=gun&authority=auth.example.com&path=%2Fp&host=h.example.com&serviceName=svc%2Fname#VLESS%20gRPC'
      )
    })

    it('handles splithttp->xhttp with mode and kcp with seed/headerType', () => {
      expect(
        produce({
          type: 'vless',
          name: 'VLESS SplitHTTP',
          server: 'vless.example.com',
          port: 443,
          uuid: 'uuid-xhttp',
          tls: true,
          network: 'splithttp',
          mode: '',
        })
      ).toBe(
        'vless://uuid-xhttp@vless.example.com:443?security=tls&type=xhttp&mode=auto#VLESS%20SplitHTTP'
      )

      expect(
        produce({
          type: 'vless',
          name: 'VLESS KCP',
          server: 'vless.example.com',
          port: 443,
          uuid: 'uuid-kcp',
          network: 'kcp',
          seed: 'my-seed',
          headerType: 'wechat-video',
        })
      ).toBe(
        'vless://uuid-kcp@vless.example.com:443?security=none&type=kcp&seed=my-seed&headerType=wechat-video#VLESS%20KCP'
      )
    })
  })

  describe('trojan', () => {
    it('preserves REALITY sid/pbk/spx ordering and emits _mode/_extra inside reality-opts', () => {
      const uri = produce({
        type: 'trojan',
        name: 'Trojan Reality',
        server: 'trojan.example.com',
        port: 443,
        password: 'pw',
        sni: 'sni.example.com',
        'skip-cert-verify': true,
        alpn: ['h2', 'http/1.1'],
        'client-fingerprint': 'firefox',
        'reality-opts': {
          'public-key': 'pub+key',
          'short-id': 'deadbeef',
          '_spider-x': '/spx',
        },
        _mode: 'gun',
        _extra: 'ext',
        udp: true,
      })

      expect(uri).toBe(
        'trojan://pw@trojan.example.com:443?sni=sni.example.com&allowInsecure=1&alpn=h2%2Chttp%2F1.1&fp=firefox&security=reality&sid=deadbeef&pbk=pub%2Bkey&spx=%2Fspx&mode=gun&extra=ext&udp=1#Trojan%20Reality'
      )
    })

    it('gates _mode and _extra out when reality-opts is absent', () => {
      const uri = produce({
        type: 'trojan',
        name: 'Trojan TLS',
        server: 'trojan.example.com',
        port: 443,
        password: 'pw',
        tls: true,
        _mode: 'should-not-emit',
        _extra: 'should-not-emit',
        udp: false,
      })

      expect(uri).toBe(
        'trojan://pw@trojan.example.com:443?sni=trojan.example.com&security=tls&udp=0#Trojan%20TLS'
      )
    })

    it('normalizes ws v2ray-http-upgrade and preserves grpc serviceName -> authority -> mode order', () => {
      expect(
        produce({
          type: 'trojan',
          name: 'Trojan WS',
          server: 'trojan.example.com',
          port: 443,
          password: 'pw',
          tls: true,
          network: 'ws',
          'ws-opts': {
            'v2ray-http-upgrade': true,
            path: ['/ws-a', '/ws-b'],
            headers: { Host: ['h1.example.com', 'h2.example.com'] },
          },
        })
      ).toBe(
        'trojan://pw@trojan.example.com:443?sni=trojan.example.com&type=httpupgrade&path=%2Fws-a&host=h1.example.com&security=tls#Trojan%20WS'
      )

      expect(
        produce({
          type: 'trojan',
          name: 'Trojan gRPC',
          server: 'trojan.example.com',
          port: 443,
          password: 'pw',
          tls: true,
          network: 'grpc',
          'grpc-opts': {
            'grpc-service-name': 'grpc-svc',
            '_grpc-authority': 'auth.trojan.com',
            '_grpc-type': 'multi',
          },
        })
      ).toBe(
        'trojan://pw@trojan.example.com:443?sni=trojan.example.com&type=grpc&serviceName=grpc-svc&authority=auth.trojan.com&mode=multi&security=tls#Trojan%20gRPC'
      )

      expect(
        produce({
          type: 'trojan',
          name: 'Trojan gRPC Default',
          server: 'trojan.example.com',
          port: 443,
          password: 'pw',
          network: 'grpc',
          'grpc-opts': {},
        })
      ).toBe(
        'trojan://pw@trojan.example.com:443?sni=trojan.example.com&type=grpc&mode=gun&security=none#Trojan%20gRPC%20Default'
      )
    })
  })

  describe('hysteria2', () => {
    it('encodes all parameters with insecure=1 and udp=1|0', () => {
      const uri = produce({
        type: 'hysteria2',
        name: 'Hy2 Node',
        server: 'hy2.example.com',
        port: 443,
        password: 'p@ss/word',
        'hop-interval': '30',
        keepalive: 15,
        'skip-cert-verify': true,
        obfs: 'salamander',
        'obfs-password': 'obfs+pw',
        sni: 'sni.hy2.com',
        ports: '443-500',
        'tls-fingerprint': 'aa:bb',
        tfo: true,
        udp: true,
      })

      expect(uri).toBe(
        'hysteria2://p%40ss%2Fword@hy2.example.com:443?hop-interval=30&keepalive=15&insecure=1&obfs=salamander&obfs-password=obfs%2Bpw&sni=sni.hy2.com&mport=443-500&pinSHA256=aa%3Abb&fastopen=1&udp=1#Hy2%20Node'
      )
    })
  })

  describe('hysteria', () => {
    it('deduplicates tfo/fast-open to fastopen=1, uses first alpn element, insecure=1, single-hyphen replace, and skips _ keys', () => {
      const uri = produce({
        type: 'hysteria',
        name: 'Hy1 Node',
        server: 'hy1.example.com',
        port: 443,
        alpn: ['h3', 'h2'],
        'skip-cert-verify': true,
        tfo: true,
        'fast-open': true,
        ports: '1000-2000',
        'auth-str': 'secret',
        up: '50',
        down: '100',
        _obfs: 'xplus',
        obfs: 'param1',
        sni: 'peer.example.com',
        udp: false,
        'custom-multi-key': 'val 1',
        _ignored: 'nope',
      })

      expect(uri).toBe(
        'hysteria://hy1.example.com:443?alpn=h3&insecure=1&fastopen=1&mport=1000-2000&auth=secret&upmbps=50&downmbps=100&obfs=xplus&obfsParam=param1&peer=peer.example.com&udp=0&custom_multi-key=val%201#Hy1%20Node'
      )
    })
  })

  describe('tuic', () => {
    it('deduplicates tfo/fast-open to fast_open=1, uses allow_insecure=1, first alpn element, all-hyphen replace, and returns empty when token is set', () => {
      const uri = produce({
        type: 'tuic',
        name: 'TUIC Node',
        server: 'tuic.example.com',
        port: 443,
        uuid: 'uuid-tuic',
        password: 'pw!',
        tls: true,
        alpn: ['h3', 'h2'],
        'skip-cert-verify': true,
        tfo: true,
        'fast-open': true,
        'disable-sni': true,
        'reduce-rtt': true,
        'congestion-controller': 'bbr',
        udp: true,
        'udp-relay-mode': 'native',
        _hidden: 'skip',
      })

      expect(uri).toBe(
        'tuic://uuid-tuic:pw!@tuic.example.com:443?alpn=h3&allow_insecure=1&fast_open=1&disable_sni=1&reduce_rtt=1&congestion_control=bbr&udp=1&udp_relay_mode=native#TUIC%20Node'
      )

      expect(
        produce({
          type: 'tuic',
          name: 'TUIC v4',
          server: 'tuic.example.com',
          port: 443,
          token: 'v4-token',
        })
      ).toBe('')
    })
  })

  describe('anytls', () => {
    it('preserves insecure=1, REALITY security/pbk/sid order, unencoded-comma array alpn, udp, and idle session params', () => {
      const uri = produce({
        type: 'anytls',
        name: 'AnyTLS Reality',
        server: 'anytls.example.com',
        port: 443,
        password: 'p@ss',
        'skip-cert-verify': true,
        sni: 'sni.anytls.com',
        'client-fingerprint': 'chrome',
        'reality-opts': {
          'public-key': 'pub+key',
          'short-id': '1234',
          '_spider-x': '/ignored-in-anytls',
        },
        alpn: ['h2', 'http/1.1'],
        udp: true,
        'idle-session-check-interval': 30,
        'idle-session-timeout': 60,
        'min-idle-session': 5,
      })

      expect(uri).toBe(
        'anytls://p%40ss@anytls.example.com:443/?insecure=1&sni=sni.anytls.com&fp=chrome&security=reality&pbk=pub%2Bkey&sid=1234&alpn=h2,http%2F1.1&udp=1&idleSessionCheckInterval=30&idleSessionTimeout=60&minIdleSession=5#AnyTLS%20Reality'
      )
    })

    it('ignores non-array alpn and omits /? when no params exist', () => {
      const uri = produce({
        type: 'anytls',
        name: 'AnyTLS Minimal',
        server: 'anytls.example.com',
        port: 443,
        password: 'pw',
        alpn: 'h2',
      })

      expect(uri).toBe('anytls://pw@anytls.example.com:443#AnyTLS%20Minimal')
    })
  })

  describe('mieru', () => {
    it('encodes mierus URI with port-range, protocol, and optional params', () => {
      const uri = produce({
        type: 'mieru',
        name: 'Mieru Node',
        server: 'mieru.example.com',
        port: 2012,
        'port-range': '2012-2022',
        username: 'user@1',
        password: 'p@ss',
        transport: 'udp',
        mtu: 1400,
        multiplexing: 'MULTIPLEXING_HIGH',
        'handshake-mode': 'HANDSHAKE_STANDARD',
        'traffic-pattern': 'default',
      })

      expect(uri).toBe(
        'mierus://user%401:p%40ss@mieru.example.com?profile=Mieru%20Node&port=2012-2022&protocol=UDP&mtu=1400&multiplexing=MULTIPLEXING_HIGH&handshake-mode=HANDSHAKE_STANDARD&traffic-pattern=default'
      )
    })
  })

  describe('wireguard', () => {
    it('encodes publickey, udp=1|0, unchanged hyphenated fallback keys, skips _ keys, and formats ip/ipv6 addresses', () => {
      const uri = produce({
        type: 'wireguard',
        name: 'WG Dual',
        server: 'wg.example.com',
        port: 51820,
        'private-key': 'priv+key=',
        'public-key': 'pub+key=',
        ip: '10.0.0.2',
        ipv6: 'fd00::2',
        mtu: 1280,
        'pre-shared-key': 'psk+1',
        udp: true,
        _internal: 'skip',
      })

      expect(uri).toBe(
        'wireguard://priv%2Bkey%3D@wg.example.com:51820/?publickey=pub+key=&mtu=1280&pre-shared-key=psk%2B1&udp=1&address=10.0.0.2/32,fd00::2/128#WG%20Dual'
      )

      const ipv4Only = produce({
        type: 'wireguard',
        name: 'WG v4',
        server: 'wg.example.com',
        port: 51820,
        'private-key': 'priv',
        ip: '10.0.0.2',
        udp: false,
      })
      expect(ipv4Only).toBe(
        'wireguard://priv@wg.example.com:51820/?udp=0&address=10.0.0.2/32#WG%20v4'
      )

      const ipv6Only = produce({
        type: 'wireguard',
        name: 'WG v6',
        server: 'wg.example.com',
        port: 51820,
        'private-key': 'priv',
        ipv6: 'fd00::2',
      })
      expect(ipv6Only).toBe(
        'wireguard://priv@wg.example.com:51820/?address=fd00::2/128#WG%20v6'
      )
    })
  })
})
