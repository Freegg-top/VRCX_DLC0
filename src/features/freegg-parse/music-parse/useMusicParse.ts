// 歌单/单曲解析页的状态机：会话 → 音乐功能状态 → 绑定 / 解析 / 生成。
// 所有网络请求都走 freeggApiRepository；界面只读这里的状态。

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import {
    freeggGet,
    freeggLogin,
    freeggLogout,
    freeggPost,
    freeggRequest,
    freeggSessionGet,
    freeggUrl
} from '@/features/freegg-parse/freeggApiRepository';

import {
    buildBindCookieBody,
    buildGenerateBody,
    buildPlaylistPath,
    buildQrCheckPath,
    buildQrNewPath,
    buildUnbindBody,
    DEFAULT_MUSIC_QUALITY,
    hasBoundPlatform,
    isUnauthorizedError,
    mapQrCode,
    MUSIC_API_PATHS,
    MUSIC_QR_POLL_INTERVAL_MS,
    parseJsonRecord,
    pickSourceId,
    readApiError,
    resolveKind,
    type MusicGenerateResult,
    type MusicKind,
    type MusicOrder,
    type MusicOutputMode,
    type MusicParseResult,
    type MusicQrStatus,
    type MusicQuality,
    type MusicSource,
    type MusicState
} from './MusicParseModel';

export type MusicParsePhase = 'booting' | 'login' | 'ready' | 'failed';
export type BindPlatform = 'netease' | 'qq';

/** `message` 为空表示拿不到服务器文案，界面退回通用提示。 */
export type MusicErrorState = {
    message: string | null;
};

export type MusicQrSession = {
    platform: BindPlatform;
    status: MusicQrStatus;
    image: string | null;
    /** 服务器附带的失败原因（例如 QQ 音乐的 no-qm）。 */
    message: string | null;
};

export type MusicGeneratedLink = {
    /** 补全域名后的完整播放链接。 */
    link: string;
    ttlDays: number;
    expiresAt: number;
    warning: string | null;
    trackTotal: number;
    expandedTotal: number;
};

type MusicMe = {
    username?: string | null;
    display_name?: string | null;
};

type MusicQrNew = {
    key?: string;
    sig?: string;
    qrimg?: string;
};

type BindRequest = {
    platform: BindPlatform;
    /** 每次请求都换一张二维码，用 nonce 触发重新拉取。 */
    nonce: number;
};

function toErrorState(error: unknown): MusicErrorState {
    return { message: readApiError(error)?.message ?? null };
}

export function useMusicParse() {
    const [phase, setPhase] = useState<MusicParsePhase>('booting');
    const [bootNonce, setBootNonce] = useState(0);
    const [bootError, setBootError] = useState<MusicErrorState | null>(null);
    const [sessionName, setSessionName] = useState('');

    const [username, setUsername] = useState('');
    const [password, setPassword] = useState('');
    const [remember, setRemember] = useState(true);
    const [loginBusy, setLoginBusy] = useState(false);
    const [loginError, setLoginError] = useState<MusicErrorState | null>(null);

    const [state, setState] = useState<MusicState | null>(null);
    const [stateLoading, setStateLoading] = useState(false);
    const [stateError, setStateError] = useState<MusicErrorState | null>(null);

    const [bindRequest, setBindRequest] = useState<BindRequest | null>(null);
    const [qr, setQr] = useState<MusicQrSession | null>(null);
    const [cookie, setCookie] = useState('');
    const [cookieBusy, setCookieBusy] = useState(false);
    const [bindError, setBindError] = useState<MusicErrorState | null>(null);
    const [unbinding, setUnbinding] = useState<string | null>(null);

    const [sourceId, setSourceId] = useState('');
    const [kindState, setKindState] = useState<MusicKind>('playlist');
    const [link, setLink] = useState('');
    const [parsing, setParsing] = useState(false);
    const [parseError, setParseError] = useState<MusicErrorState | null>(null);
    const [result, setResult] = useState<MusicParseResult | null>(null);

    const [mode, setMode] = useState<MusicOutputMode>('lite');
    const [quality, setQuality] = useState<MusicQuality>(DEFAULT_MUSIC_QUALITY);
    const [order, setOrder] = useState<MusicOrder>('list');
    const [generating, setGenerating] = useState(false);
    const [generateError, setGenerateError] = useState<MusicErrorState | null>(
        null
    );
    const [generated, setGenerated] = useState<MusicGeneratedLink | null>(null);

    const qrTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
    const qrTokenRef = useRef(0);
    const qrCheckingRef = useRef<number | null>(null);

    const stopQrPolling = useCallback(() => {
        if (qrTimerRef.current !== null) {
            clearInterval(qrTimerRef.current);
            qrTimerRef.current = null;
        }
        // 令牌自增后，在途的轮询结果一律作废
        qrTokenRef.current += 1;
        qrCheckingRef.current = null;
    }, []);

    const resetResults = useCallback(() => {
        setResult(null);
        setGenerated(null);
        setParseError(null);
        setGenerateError(null);
    }, []);

    /** 网站登录态失效：清掉本地会话，回登录卡片。 */
    const expireSession = useCallback(() => {
        stopQrPolling();
        void freeggLogout().catch(() => undefined);
        setBindRequest(null);
        setQr(null);
        setState(null);
        resetResults();
        setPhase('login');
    }, [resetResults, stopQrPolling]);

    const loadState = useCallback(async () => {
        setStateLoading(true);
        setStateError(null);
        try {
            const data = await freeggGet<MusicState>(MUSIC_API_PATHS.state);
            if (data.logged_in === false) {
                expireSession();
                return;
            }
            setState(data);
            setSourceId((current) => pickSourceId(data, current));
            setPhase('ready');
        } catch (error) {
            if (isUnauthorizedError(error)) {
                expireSession();
                return;
            }
            setStateError(toErrorState(error));
            setPhase('ready');
        } finally {
            setStateLoading(false);
        }
    }, [expireSession]);

    // 启动：本地有会话才去网站核对，核对不过就退回登录卡片
    useEffect(() => {
        let active = true;
        const boot = async () => {
            setPhase('booting');
            setBootError(null);
            try {
                const session = await freeggSessionGet();
                if (!active) {
                    return;
                }
                if (!session.loggedIn) {
                    setPhase('login');
                    return;
                }
                setSessionName(session.username ?? '');
                let name = session.username ?? '';
                try {
                    const me = await freeggGet<MusicMe>(MUSIC_API_PATHS.me);
                    name = me.display_name || me.username || name;
                } catch (error) {
                    // 未登录时网站返回 200 + success:false，接口层会抛错
                    const info = readApiError(error);
                    if (!info || (info.status !== 200 && info.status !== 401)) {
                        throw error;
                    }
                    try {
                        await freeggLogout();
                    } catch {
                        // 清不掉本地登录态也没关系，登录卡片照样能用
                    }
                    if (!active) {
                        return;
                    }
                    setPhase('login');
                    return;
                }
                if (!active) {
                    return;
                }
                setSessionName(name);
                await loadState();
            } catch (error) {
                if (!active) {
                    return;
                }
                setBootError(toErrorState(error));
                setPhase('failed');
            }
        };
        void boot();
        return () => {
            active = false;
        };
    }, [bootNonce, loadState]);

    // 网易云和 QQ 音乐都没绑：直接打开绑定卡片
    useEffect(() => {
        if (!state?.enabled || hasBoundPlatform(state)) {
            return;
        }
        setBindRequest(
            (current) => current ?? { platform: 'netease', nonce: 0 }
        );
    }, [state]);

    // 二维码：拉新码 → 每 2.5 秒轮询一次，切换平台 / 关闭 / 卸载时停掉
    useEffect(() => {
        if (!bindRequest) {
            return;
        }
        const { platform } = bindRequest;
        stopQrPolling();
        const token = qrTokenRef.current;
        let cancelled = false;
        let qrToken = '';
        setQr({ platform, status: 'loading', image: null, message: null });
        setBindError(null);

        const isStale = () => cancelled || qrTokenRef.current !== token;

        const poll = async () => {
            if (qrCheckingRef.current === token) {
                // 上一次还没回来，避免请求叠在一起
                return;
            }
            qrCheckingRef.current = token;
            try {
                // 用原始请求：扫码状态靠响应体里的 code，不看 success
                const response = await freeggRequest({
                    method: 'GET',
                    path: buildQrCheckPath(platform, qrToken)
                });
                if (isStale()) {
                    return;
                }
                if (response.status === 401) {
                    expireSession();
                    return;
                }
                const record = parseJsonRecord(response.data);
                const status = mapQrCode(platform, record?.code);
                const message =
                    typeof record?.message === 'string' ? record.message : null;
                if (status === 'confirmed') {
                    stopQrPolling();
                    setQr((current) =>
                        current
                            ? { ...current, status, message: null }
                            : current
                    );
                    setBindRequest(null);
                    await loadState();
                    return;
                }
                if (status === 'waiting' || status === 'scanned') {
                    setQr((current) =>
                        current
                            ? { ...current, status, message: null }
                            : current
                    );
                    return;
                }
                // 过期 / 取消 / 失败：停轮询，等用户手动换一张
                stopQrPolling();
                setQr((current) =>
                    current ? { ...current, status, message } : current
                );
            } catch (error) {
                if (isStale()) {
                    return;
                }
                stopQrPolling();
                setQr((current) =>
                    current
                        ? {
                              ...current,
                              status: 'failed',
                              message: readApiError(error)?.message ?? null
                          }
                        : current
                );
            } finally {
                if (qrCheckingRef.current === token) {
                    qrCheckingRef.current = null;
                }
            }
        };

        const start = async () => {
            try {
                const data = await freeggGet<MusicQrNew>(
                    buildQrNewPath(platform)
                );
                if (isStale()) {
                    return;
                }
                qrToken =
                    platform === 'qq' ? (data.sig ?? '') : (data.key ?? '');
                if (!qrToken || !data.qrimg) {
                    setQr({
                        platform,
                        status: 'failed',
                        image: null,
                        message: null
                    });
                    return;
                }
                setQr({
                    platform,
                    status: 'waiting',
                    image: data.qrimg,
                    message: null
                });
                qrTimerRef.current = setInterval(() => {
                    void poll();
                }, MUSIC_QR_POLL_INTERVAL_MS);
            } catch (error) {
                if (isStale()) {
                    return;
                }
                if (isUnauthorizedError(error)) {
                    expireSession();
                    return;
                }
                setQr({
                    platform,
                    status: 'failed',
                    image: null,
                    message: readApiError(error)?.message ?? null
                });
            }
        };
        void start();

        return () => {
            cancelled = true;
            stopQrPolling();
        };
    }, [bindRequest, expireSession, loadState, stopQrPolling]);

    const retryBoot = useCallback(() => {
        setBootNonce((current) => current + 1);
    }, []);

    const submitLogin = useCallback(async () => {
        if (loginBusy) {
            return;
        }
        setLoginBusy(true);
        setLoginError(null);
        try {
            const loggedIn = await freeggLogin({
                username,
                password,
                remember
            });
            if (!loggedIn.loggedIn) {
                // 程序侧的网络类失败（文案以 "Freegg API" 开头）不带网站说明：
                // 留空让登录卡片显示翻译好的「登录失败」，而不是一句英文报错。
                const message = loggedIn.message ?? null;
                setLoginError({
                    message:
                        message && !message.startsWith('Freegg API')
                            ? message
                            : null
                });
                return;
            }
            setSessionName(loggedIn.username ?? username);
            setPassword('');
            await loadState();
        } catch (error) {
            setLoginError(toErrorState(error));
        } finally {
            setLoginBusy(false);
        }
    }, [loadState, loginBusy, password, remember, username]);

    const logout = useCallback(async () => {
        stopQrPolling();
        setBindRequest(null);
        setQr(null);
        setState(null);
        resetResults();
        setStateError(null);
        setBindError(null);
        try {
            await freeggLogout();
        } catch {
            // 本地登录态清不掉也不影响界面，照样回登录卡片
        }
        setSessionName('');
        setPhase('login');
    }, [resetResults, stopQrPolling]);

    const openBind = useCallback((platform: BindPlatform) => {
        setBindRequest((current) => ({
            platform,
            nonce: (current?.nonce ?? 0) + 1
        }));
    }, []);

    const closeBind = useCallback(() => {
        stopQrPolling();
        setBindRequest(null);
        setQr(null);
    }, [stopQrPolling]);

    const submitCookie = useCallback(async () => {
        const value = cookie.trim();
        const platform = bindRequest?.platform;
        if (!value || !platform || cookieBusy) {
            return;
        }
        setCookieBusy(true);
        setBindError(null);
        try {
            await freeggPost(
                platform === 'qq'
                    ? MUSIC_API_PATHS.qqBindCookie
                    : MUSIC_API_PATHS.neteaseBindCookie,
                buildBindCookieBody(platform, value)
            );
            setCookie('');
            stopQrPolling();
            setBindRequest(null);
            setQr(null);
            await loadState();
        } catch (error) {
            if (isUnauthorizedError(error)) {
                expireSession();
                return;
            }
            setBindError(toErrorState(error));
        } finally {
            setCookieBusy(false);
        }
    }, [
        bindRequest,
        cookie,
        cookieBusy,
        expireSession,
        loadState,
        stopQrPolling
    ]);

    const unbind = useCallback(
        async (platform: string) => {
            setUnbinding(platform);
            setBindError(null);
            try {
                await freeggPost(
                    MUSIC_API_PATHS.unbind,
                    buildUnbindBody(platform)
                );
                await loadState();
            } catch (error) {
                if (isUnauthorizedError(error)) {
                    expireSession();
                    return;
                }
                setBindError(toErrorState(error));
            } finally {
                setUnbinding(null);
            }
        },
        [expireSession, loadState]
    );

    const sources = useMemo<MusicSource[]>(() => state?.sources ?? [], [state]);
    const activeSource = useMemo(
        () => sources.find((source) => source.id === sourceId) ?? null,
        [sourceId, sources]
    );
    // 换来源后类型可能不支持，解析时用回落后的类型
    const kind = resolveKind(activeSource, kindState);

    const submitParse = useCallback(async () => {
        const input = link.trim();
        if (!input || parsing) {
            return;
        }
        setParsing(true);
        setParseError(null);
        setGenerated(null);
        try {
            const data = await freeggGet<MusicParseResult>(
                buildPlaylistPath(input, kind)
            );
            setResult(data);
            if (data.platform) {
                // 平台由服务器按链接域名判断，来源栏跟着实际结果走
                setSourceId(data.platform);
            }
        } catch (error) {
            if (isUnauthorizedError(error)) {
                expireSession();
                return;
            }
            setResult(null);
            setParseError(toErrorState(error));
        } finally {
            setParsing(false);
        }
    }, [expireSession, kind, link, parsing]);

    const submitGenerate = useCallback(async () => {
        if (!result || generating) {
            return;
        }
        setGenerating(true);
        setGenerateError(null);
        try {
            const data = await freeggPost<MusicGenerateResult>(
                MUSIC_API_PATHS.generate,
                buildGenerateBody({
                    pid: result.playlist.id,
                    platform: result.platform,
                    kind: result.kind,
                    mode,
                    quality,
                    order
                })
            );
            setGenerated({
                link: freeggUrl(data.url),
                ttlDays: data.ttl_days,
                expiresAt: data.expires_at,
                warning: data.warning ?? null,
                trackTotal: data.track_total,
                expandedTotal: data.expanded_total
            });
        } catch (error) {
            if (isUnauthorizedError(error)) {
                expireSession();
                return;
            }
            setGenerated(null);
            setGenerateError(toErrorState(error));
        } finally {
            setGenerating(false);
        }
    }, [expireSession, generating, mode, order, quality, result]);

    return {
        phase,
        bootError,
        retryBoot,
        sessionName,
        login: {
            username,
            password,
            remember,
            busy: loginBusy,
            error: loginError,
            setUsername,
            setPassword,
            setRemember,
            submit: submitLogin
        },
        logout,
        state,
        stateLoading,
        stateError,
        reloadState: loadState,
        bind: {
            platform: bindRequest?.platform ?? 'netease',
            requested: bindRequest !== null,
            qr,
            cookie,
            cookieBusy,
            error: bindError,
            unbinding,
            open: openBind,
            close: closeBind,
            setCookie,
            submitCookie,
            unbind
        },
        parse: {
            sources,
            activeSource,
            sourceId,
            kind,
            link,
            parsing,
            error: parseError,
            result,
            setSourceId,
            setKind: setKindState,
            setLink,
            submit: submitParse
        },
        generate: {
            mode,
            quality,
            order,
            busy: generating,
            error: generateError,
            result: generated,
            setMode,
            setQuality,
            setOrder,
            submit: submitGenerate
        }
    };
}

export type MusicParseController = ReturnType<typeof useMusicParse>;
