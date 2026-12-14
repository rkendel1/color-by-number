// react-native-web, with Alert made visible (react-native-web's Alert does nothing): the harness records every alert.
export * from "react-native-web";
type Button = { text?: string; style?: string; onPress?: () => void };
export const Alert = {
  alert(title: string, message?: string, buttons?: Button[]) {
    const log = ((window as unknown as { __alerts?: string[] }).__alerts ??= []);
    log.push(`${title}${message ? `: ${message}` : ""}`);
    const action = buttons?.find((b) => b.style !== "cancel");
    if (!buttons || buttons.length <= 1) window.alert(`${title}\n\n${message ?? ""}`), buttons?.[0]?.onPress?.();
    else if (window.confirm(`${title}\n\n${message ?? ""}`)) action?.onPress?.();
  },
};
// Native-module lookups some libraries make at import time; there are none on the web.
export const TurboModuleRegistry = { get: () => null, getEnforcing: () => ({}) };
