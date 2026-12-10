import { Alert, Linking } from "react-native";
import { POLICY_URL } from "../shared/links";

export function openPolicy(): void {
  if (!POLICY_URL) return Alert.alert("Not added yet", "The privacy and user policy link goes in shared/links.ts.");
  void Linking.openURL(POLICY_URL).catch(() => Alert.alert("Couldn't open the policy", POLICY_URL));
}
