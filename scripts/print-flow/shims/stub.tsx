// Native-only modules the ordering flow never reaches (photo import, the converter's web view).
import { View } from "react-native";
export const WebView = () => <View />;
export default WebView;
export const launchImageLibraryAsync = async () => ({ canceled: true, assets: null });
export const launchCameraAsync = launchImageLibraryAsync;
export const requestCameraPermissionsAsync = async () => ({ granted: false });
export const MediaTypeOptions = { Images: "Images" };
