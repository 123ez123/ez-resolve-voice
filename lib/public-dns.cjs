// 保留旧版对代理虚拟 DNS 的兼容，仅用于已校验的音频结果域名。
const {get:httpsGet}=require('node:https');
const {isIP}=require('node:net');
const endpoints = ['https://223.5.5.5/resolve', 'https://1.1.1.1/dns-query'];
const maxBytes = 64 * 1024;
function name(value) {
    if (typeof value !== 'string')
        throw Error('公共 DNS 名称无效');
    const normalized = value.toLowerCase().replace(/\.$/, '');
    if (normalized.length > 253 || !normalized.split('.').every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) || isIP(normalized))
        throw Error('公共 DNS 名称无效');
    return normalized;
}
function decodePublicDnsReply(value, host, type) {
    const expected = name(host);
    if (!value || typeof value !== 'object' || Array.isArray(value) || value.Status !== 0 || value.TC === true || !Array.isArray(value.Question) || value.Question.length !== 1 || name(value.Question[0]?.name) !== expected || value.Question[0]?.type !== type)
        throw Error('公共 DNS 响应无效');
    const records = value.Answer ?? [];
    if (!Array.isArray(records) || records.some((record) => !record || typeof record !== 'object' || !Number.isInteger(record.type)))
        throw Error('公共 DNS 记录无效');
    // DNS 可能经过多级别名；只有查询域名及其完整别名链上的地址才可使用。
    const aliases = new Set([expected]);
    for (let pass = 0; pass < records.length; pass++) {
        const before = aliases.size;
        for (const record of records)
            if (record.type === 5 && aliases.has(name(record.name)))
                aliases.add(name(record.data));
        if (aliases.size === before)
            break;
    }
    const addresses = new Map();
    for (const record of records) {
        const owner = name(record.name);
        if (record.type === 5) {
            if (!aliases.has(owner))
                throw Error('公共 DNS 别名记录无效');
            continue;
        }
        if (record.type !== 1 && record.type !== 28)
            continue;
        const family = record.type === 1 ? 4 : 6;
        if (!aliases.has(owner) || typeof record.data !== 'string' || isIP(record.data) !== family)
            throw Error('公共 DNS 地址记录无效');
        if (record.type === type)
            addresses.set(record.data, { address: record.data, family });
    }
    return [...addresses.values()];
}
async function query(endpoint, host, type, signal, options) {
    signal?.throwIfAborted();
    const timeout = new AbortController(), timer = setTimeout(() => timeout.abort(Error('公共 DNS 解析超时')), options.timeoutMs ?? 5000);
    const abort = signal ? AbortSignal.any([signal, timeout.signal]) : timeout.signal;
    const url = new URL(endpoint);
    url.searchParams.set('name', host);
    url.searchParams.set('type', type === 1 ? 'A' : 'AAAA');
    try {
        return await new Promise((resolve, reject) => {
            let request, response, finished = false;
            const finish = (error, result) => {
                if (finished)
                    return;
                finished = true;
                abort.removeEventListener('abort', cancel);
                if (error) {
                    response?.destroy();
                    request?.destroy();
                    reject(error);
                }
                else
                    resolve(result);
            };
            const cancel = () => finish(abort.reason);
            abort.addEventListener('abort', cancel, { once: true });
            if (abort.aborted) {
                cancel();
                return;
            }
            try {
                request = (options.open || httpsGet)(url, { agent: false, rejectUnauthorized: true, headers: { Accept: 'application/dns-json' }, signal: abort }, incoming => {
                    response = incoming;
                    if (finished) {
                        incoming.destroy();
                        return;
                    }
                    if (incoming.statusCode !== 200) {
                        finish(Error('公共 DNS 请求失败'));
                        return;
                    }
                    if (Number(incoming.headers['content-length']) > maxBytes) {
                        finish(Error('公共 DNS 响应过大'));
                        return;
                    }
                    const chunks = [];
                    let bytes = 0;
                    incoming.on('error', () => finish(Error('公共 DNS 响应中断')));
                    incoming.on('data', (chunk) => { bytes += chunk.length; if (bytes > maxBytes) {
                        finish(Error('公共 DNS 响应过大'));
                        return;
                    } chunks.push(chunk); });
                    incoming.on('end', () => { if (finished)
                        return; try {
                        finish(undefined, decodePublicDnsReply(JSON.parse(Buffer.concat(chunks).toString('utf8')), host, type));
                    }
                    catch {
                        finish(Error('公共 DNS 响应无效'));
                    } });
                    incoming.on('close', () => { if (!incoming.complete && !finished)
                        finish(Error('公共 DNS 响应中断')); });
                });
                request.on('error', () => finish(Error('公共 DNS 连接失败')));
            }
            catch {
                finish(Error('公共 DNS 连接失败'));
            }
        });
    }
    finally {
        clearTimeout(timer);
    }
}
async function publicDnsAddresses(host, signal, options = {}) {
    const hostname = name(host);
    signal?.throwIfAborted();
    for (const endpoint of endpoints) {
        try {
            for (const type of [1, 28]) {
                const addresses = await query(endpoint, hostname, type, signal, options);
                if (addresses.length)
                    return addresses;
            }
        }
        catch {
            signal?.throwIfAborted();
        }
    }
    throw Error('公共 DNS 解析失败，请检查网络后重试下载');
}

module.exports={publicDnsAddresses,decodePublicDnsReply};
