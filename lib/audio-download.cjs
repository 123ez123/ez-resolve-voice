const {createWriteStream}=require('node:fs');
const {unlink}=require('node:fs/promises');
const {get:httpsGet}=require('node:https');
const {Transform}=require('node:stream');
const {pipeline}=require('node:stream/promises');
const {lookup}=require('node:dns/promises');
const {isIP}=require('node:net');
const {publicDnsAddresses}=require('./public-dns.cjs');
function forbidden(ip) {
    const family = isIP(ip);
    if (family === 6)
        return !/^[23]/i.test(ip) || /^2001:db8:/i.test(ip);
    if (family !== 4)
        return true;
    const [a, b, c] = ip.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || a >= 224 || a === 169 && b === 254 || a === 172 && b >= 16 && b <= 31 || a === 192 && b === 168 || a === 100 && b >= 64 && b <= 127 || a === 198 && (b === 18 || b === 19) || a === 192 && b === 0 && (c === 0 || c === 2) || a === 198 && b === 51 && c === 100 || a === 203 && b === 0 && c === 113;
}
async function remoteAddress(raw, resolver = host => lookup(host, { all: true }), publicResolve = publicDnsAddresses, signal) {
    const url = new URL(raw);
    if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443'))
        throw Error('输出地址不合法');
    const host = url.hostname.replace(/^\[|\]$/g, '');
    let addresses = isIP(host) ? [{ address: host, family: isIP(host) }] : await resolver(host);
    // 代理可能返回虚拟 IP；只对已知的 RunningHub 输出域名独立查询公网 DNS，
    // 随后固定解析到的公网地址建立 TLS 连接，避免下载时访问内网。
    const proxyAddress = (ip) => {
        if(isIP(ip)===4)return /^198\.(18|19)\./.test(ip);
        if(isIP(ip)!==6)return false;
        // macOS 代理同时返回 IPv4 和 IPv6 映射（本机实测 ::ffff:0:c612:c8）。
        // 只识别 198.18/15 测试网段的映射，随后仍要求独立解析并固定公网 IP。
        const canonical=new URL('https://['+ip+']/').hostname;
        return /^\[::ffff:(?:0:)?c6(?:12|13):[0-9a-f]{1,4}\]$/i.test(canonical);
    };
    if (/^rh-comfyui\d+\.tos-cn-beijing\.volces\.com$/i.test(host) && addresses.length && addresses.every(x => proxyAddress(x.address))) {
        try {
            addresses = await publicResolve(host, signal);
        }
        catch (error) {
            signal?.throwIfAborted();
            throw Error('下载域名被代理虚拟 DNS 接管，公网解析失败；请为 ' + host + ' 设置真实 DNS 后重试下载，无需重新生成');
        }
    }
    if (!addresses.length || addresses.some(x => forbidden(x.address)))
        throw Error('输出地址禁止访问内部网络');
    return { url, addresses: addresses.map(x => ({ address: x.address, family: isIP(x.address) })) };
}
async function safeRemoteUrl(raw) { return (await remoteAddress(raw)).url; }
async function abortable(work, signal) { let cancel; const stopped = new Promise((_, reject) => { cancel = () => reject(signal.reason); signal.addEventListener('abort', cancel, { once: true }); if (signal.aborted)
    cancel(); }); try {
    return await Promise.race([work, stopped]);
}
finally {
    signal.removeEventListener('abort', cancel);
} }
async function download(raw, dest, signal, options = {}) {
    const maxBytes = options.maxBytes ?? Number(process.env.EZ_MAX_RESULT_BYTES || 4 * 1024 ** 3);
    if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0 || maxBytes > 64 * 1024 ** 3)
        throw Error('结果下载大小上限无效');
    const abort = signal ? AbortSignal.any([signal, AbortSignal.timeout(180000)]) : AbortSignal.timeout(180000);
    abort.throwIfAborted();
    const { url, addresses } = await abortable(remoteAddress(raw, options.resolve, options.publicResolve, abort), abort);
    abort.throwIfAborted();
    const pinned = (_host, opts, callback) => {
        const family = typeof opts === 'number' ? opts : opts.family, list = family ? addresses.filter(x => x.family === family) : addresses;
        if (!list.length) {
            callback(Error('结果地址没有兼容的公网 IP'), '', 0);
            return;
        }
        if (typeof opts === 'object' && opts.all)
            callback(null, list);
        else
            callback(null, list[0].address, list[0].family);
    };
    const response = await new Promise((resolve, reject) => { (options.open || httpsGet)(url, { lookup: pinned, agent: false, rejectUnauthorized: true, headers: { 'Accept-Encoding': 'identity' }, signal: abort }, resolve).on('error', reject); });
    const limitError = () => Error('结果超过 ' + (maxBytes >= 1024 ** 3 ? maxBytes / 1024 ** 3 + ' GB' : Math.ceil(maxBytes / 1024) + ' KB') + ' 下载上限，请缩小片段或调整后台 EZ_MAX_RESULT_BYTES');
    if (!response.statusCode || response.statusCode < 200 || response.statusCode >= 300) {
        response.destroy();
        throw Error('结果下载失败 HTTP ' + response.statusCode);
    }
    if (Number(response.headers['content-length']) > maxBytes) {
        response.destroy();
        throw limitError();
    }
    let bytes = 0, opened = false;
    const output = createWriteStream(dest);
    output.once('open', () => opened = true);
    const limiter = new Transform({ transform(chunk, _, done) { bytes += chunk.length; done(bytes > maxBytes ? limitError() : null, chunk); } });
    try {
        await pipeline(response, limiter, output, { signal: abort });
    }
    catch (error) {
        if (opened)
            await unlink(dest).catch(() => { });
        throw error;
    }
}

module.exports={download,safeRemoteUrl,remoteAddress};
