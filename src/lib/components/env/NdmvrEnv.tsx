import NdmvrBase, { type NdmvrBaseProps } from "./NdmvrBase.tsx";
import NdmvrContent from "../scene/NdmvrContent.tsx";
import SceneDecorations from "../scene/SceneDecorations.tsx";
import Menu from "../ui/shared/menu/Menu.tsx";
import Demo from "../ui/shared/menu/panels/Demo.tsx";
import { HttpConnectionMenu, WsConnectionMenu } from "../ui/shared/menu/panels/ConnectionMenu.tsx";
import BrowserMenu from "../ui/shared/menu/BrowserMenu.tsx";
import BinInfo from "../ui/shared/menu/panels/BinInfo.tsx";
import DrawOptions from "../ui/shared/menu/panels/DrawOptions.tsx";
import SettingsPanel from "../ui/shared/menu/panels/settings/SettingsPanel.tsx";
import BrowserContent from "../ui/shared/browser/BrowserContent.tsx";
import type { BrowserConfig } from "../ui/shared/browser/BrowserContent.tsx";
import Chat from "../ui/shared/menu/panels/Chat.tsx";
import { FeatureKey, useFeatureFlagStore } from "../../stores/feature/store.ts";

export interface NdmvrEnvProps extends NdmvrBaseProps {
  menuDefaultOpen?: boolean;
  browserConfig?: BrowserConfig;
}

export default function NdmvrEnv({
  children,
  menuDefaultOpen = true,
  browserConfig,
  interactive = true,
}: NdmvrEnvProps) {
  const { isFeatureEnabled } = useFeatureFlagStore();
  const chatEnabled = isFeatureEnabled(FeatureKey.Chat, false);

  return (
    <NdmvrBase interactive={interactive}>
      <SceneDecorations />
      <NdmvrContent />
      <Menu defaultOpen={menuDefaultOpen}>
        <Demo />
        <HttpConnectionMenu />
        <WsConnectionMenu />
        <BrowserMenu browserConfig={browserConfig} />
        {chatEnabled && <Chat />}
        <BinInfo />
        <DrawOptions />
        <SettingsPanel />
      </Menu>
      <BrowserContent browserConfig={browserConfig} />
      {children}
    </NdmvrBase>
  );
}
