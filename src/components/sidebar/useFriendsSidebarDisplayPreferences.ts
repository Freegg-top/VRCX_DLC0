import { usePreferencesStore } from '@/state/preferencesStore';

export function useFriendsSidebarDisplayPreferences() {
    const randomUserColours = usePreferencesStore(
        (state) => state.randomUserColours
    );
    const randomUserColourStyle = usePreferencesStore(
        (state) => state.randomUserColourStyle
    );
    const trustColor = usePreferencesStore((state) => state.trustColor);
    const preferencesHydrated = usePreferencesStore(
        (state) => state.preferencesHydrated
    );
    const ageGatedInstancesVisiblePreference = usePreferencesStore(
        (state) => state.isAgeGatedInstancesVisible
    );
    const showInstanceIdInLocation = usePreferencesStore(
        (state) => state.showInstanceIdInLocation
    );
    const showSidebarAvatarFramePreference = usePreferencesStore(
        (state) => state.showSidebarAvatarFrame
    );
    const showSidebarNameplatePreference = usePreferencesStore(
        (state) => state.showSidebarNameplate
    );
    const simpleMode = usePreferencesStore((state) => state.simpleMode);
    const ageGatedInstancesVisible =
        preferencesHydrated && ageGatedInstancesVisiblePreference;
    // 简洁模式：装扮只在模式生效时被覆盖为关闭，不写回 showSidebar* 偏好。
    const showSidebarAvatarFrame =
        !simpleMode && showSidebarAvatarFramePreference;
    const showSidebarNameplate = !simpleMode && showSidebarNameplatePreference;

    return {
        ageGatedInstancesVisible,
        randomUserColours,
        randomUserColourStyle,
        showInstanceIdInLocation,
        showSidebarAvatarFrame,
        showSidebarNameplate,
        simpleMode,
        trustColor
    };
}
