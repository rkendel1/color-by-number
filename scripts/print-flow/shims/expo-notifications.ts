export const setNotificationHandler = () => {};
export const addNotificationResponseReceivedListener = () => ({ remove() {} });
export const getPermissionsAsync = async () => ({ status: "denied", granted: false, canAskAgain: false });
export const requestPermissionsAsync = getPermissionsAsync;
export const scheduleNotificationAsync = async () => "";
