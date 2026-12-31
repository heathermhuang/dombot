import { useEffect, useState } from 'react';
import { Keyboard, Platform, TextInput } from 'react-native';

// iOS can replay keyboard frame notifications as it hands a window from
// the cover to the inner display, even after the editor has resigned focus.
export function useKeyboardVisible() {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const hide = () => setVisible(false);
    const show = () =>
      setVisible(
        Platform.OS !== 'ios' || !!TextInput.State.currentlyFocusedInput(),
      );
    const listeners = [
      Keyboard.addListener('keyboardDidShow', show),
      Keyboard.addListener('keyboardDidHide', hide),
    ];
    if (Platform.OS === 'ios')
      listeners.push(
        Keyboard.addListener('keyboardWillShow', show),
        Keyboard.addListener('keyboardWillHide', hide),
      );
    return () => listeners.forEach((listener) => listener.remove());
  }, []);
  return visible;
}
