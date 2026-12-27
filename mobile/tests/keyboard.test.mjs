import { registerHooks } from 'node:module';
import test from 'node:test';
import assert from 'node:assert/strict';

// Run the actual hook in Node with a controllable focus and notification stream.
// This test file runs in its own process, without a native React renderer.
const modules = {
  react:
    'export const useState = value => [value, flag => globalThis.keyboardTest.visible=flag]; export const useEffect = run => {globalThis.keyboardTest.cleanup=run()};',
  'react-native': `
    export const Platform={get OS(){return globalThis.keyboardTest.os}};
    export const TextInput={State:{currentlyFocusedInput:()=>globalThis.keyboardTest.focused}};
    export const Keyboard={addListener(name,callback){
      const events=globalThis.keyboardTest.events;
      events.set(name,callback);
      return { remove:()=>events.delete(name) };
    }};
  `,
};
const hooks = registerHooks({
  resolve(name, context, next) {
    if (!Object.hasOwn(modules, name)) return next(name, context);
    return {
      url: 'data:text/javascript,' + encodeURIComponent(modules[name]),
      shortCircuit: true,
    };
  },
});
const { useKeyboardVisible } = await import('../src/useKeyboardVisible.ts');
hooks.deregister();

function mount(t, os) {
  const state = { os, focused: null, events: new Map(), visible: false };
  globalThis.keyboardTest = state;
  assert.equal(useKeyboardVisible(), false);
  t.after(() => {
    state.cleanup();
    assert.equal(state.events.size, 0);
    delete globalThis.keyboardTest;
  });
  return state;
}

test('Duo display handoff after dismissal keeps navigation visible', (t) => {
  const k = mount(t, 'ios');
  k.focused = {};
  k.events.get('keyboardWillShow')();
  assert.equal(k.visible, true);
  k.events.get('keyboardDidShow')();
  k.focused = null;
  k.events.get('keyboardWillHide')();
  k.events.get('keyboardDidHide')();
  // The new display may replay both events without a focused editor.
  k.events.get('keyboardWillShow')();
  assert.equal(k.visible, false);
  k.events.get('keyboardDidShow')();
  assert.equal(k.visible, false);
});
test('a focused editor can reopen on the other display', (t) => {
  const k = mount(t, 'ios');
  k.events.get('keyboardWillShow')();
  assert.equal(k.visible, false);
  k.focused = {};
  k.events.get('keyboardDidShow')();
  assert.equal(k.visible, true);
  k.events.get('keyboardDidHide')();
  assert.equal(k.visible, false);
});
test('Android follows the native did-show and did-hide signals', (t) => {
  const k = mount(t, 'android');
  assert.equal(k.events.size, 2);
  k.events.get('keyboardDidShow')();
  assert.equal(k.visible, true);
  k.events.get('keyboardDidHide')();
  assert.equal(k.visible, false);
});
