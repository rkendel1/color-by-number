import { Alert, Linking } from "react-native";
import { PRIVACY_URL, TERMS_URL } from "../shared/links";

export function openLink(url: string): void {
  void Linking.openURL(url).catch(() => Alert.alert("Couldn't open the page", url));
}

export const openPrivacy = () => openLink(PRIVACY_URL);
export const openTerms = () => openLink(TERMS_URL);
