import { useState } from "react";
import { Alert, Pressable, StyleSheet, Text } from "react-native";
import { useMutation, useSession } from "@feltdb/feltkit/native";
import { api } from "../feltkit/_generated/api";
import { describe } from "../shared/rules";
import { DELETE_ACCOUNT_WARNING } from "../shared/links";
import { C } from "./theme";

/** Shown to someone signed in with an account: erases their games, then the account. Asks first. */
export function DeleteAccount() {
  const { session, deleteAccount } = useSession();
  const erase = useMutation(api.account.eraseMine);
  const [busy, setBusy] = useState(false);
  if (!session?.principal?.id.startsWith("acct_")) return null;
  const run = async () => {
    setBusy(true);
    try {
      await erase({});
      await deleteAccount();
      Alert.alert("Account deleted", "Your games and sign-in are gone from the server.");
    } catch (error) {
      Alert.alert("Couldn't delete the account", `${describe(error)} Try again when you're connected.`);
    } finally {
      setBusy(false);
    }
  };
  const ask = () =>
    Alert.alert("Delete your account?", DELETE_ACCOUNT_WARNING, [
      { text: "Keep it", style: "cancel" },
      { text: "Delete account", style: "destructive", onPress: () => void run() },
    ]);
  return (
    <Pressable onPress={ask} disabled={busy} accessibilityRole="button" style={styles.button}>
      <Text style={styles.text}>{busy ? "Deleting…" : "Delete account"}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: { paddingVertical: 12, alignItems: "center" },
  text: { color: C.warn, fontWeight: "600", fontSize: 15 },
});
