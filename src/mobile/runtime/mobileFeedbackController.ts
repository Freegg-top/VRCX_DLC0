import { commands } from '../bindings';

/**
 * 反馈提交（与桌面设置页 `SettingsFeedbackTab` 同一个命令）。
 *
 * 草稿、提交中、感谢态与冷却时间沿用共享的 `feedbackDraftStore`，
 * 这里只负责把内容交给后端 `app__telemetry_submit_feedback`。
 */
export async function submitMobileFeedback(content: string): Promise<void> {
    const text = content.trim();
    if (!text) {
        return;
    }
    await commands.appTelemetrySubmitFeedback(text);
}
