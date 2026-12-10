// 云端查询页面的本地格式化工具 (对应旧版 dayjs('YYYY-MM-DD HH:mm') 用法)。

function pad(value: number): string {
    return String(value).padStart(2, '0');
}

/** 解析失败或空值返回空串, 调用方以 '—' 兜底展示。 */
export function formatCloudLookupTime(value: unknown): string {
    if (value == null || value === '') {
        return '';
    }
    const date = new Date(String(value));
    if (Number.isNaN(date.getTime())) {
        return '';
    }
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(
        date.getDate()
    )} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
