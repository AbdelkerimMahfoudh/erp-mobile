import React, { useEffect, useRef, useState } from 'react';
import { Animated, AppState, Easing, Platform, Pressable, StyleSheet, TextInput, View, type TextInputInstance } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { ClipboardPaste } from 'lucide-react-native';
import { Text } from '../ui/Text';
import { useColors } from '../../lib/design/theme';
import { radius, space } from '../../lib/design/tokens';
import { useReduceMotionSetting } from '../../lib/design/use-reduce-motion';
import { APP_FIELD_MARKER, NO_NATIVE_OUTLINE } from '../ui/field-chrome';

/** The first run of exactly `length` digits in a text — a WhatsApp message, a copied code, a typed one. */
export function codeIn(text: string | null | undefined, length = 6): string | null {
  const match = (text ?? '').match(new RegExp(`(?<!\\d)\\d{${length}}(?!\\d)`));
  return match ? match[0] : null;
}

export interface CodeBoxesProps {
  value: string;
  onChange: (code: string) => void;
  /** Called once when the last digit arrives — typed, pasted or filled by the keyboard's suggestion. */
  onComplete: (code: string) => void;
  error?: boolean;
  /** While the code is being checked: the boxes hold still and take nothing new. */
  busy?: boolean;
  /** The code was accepted: the boxes turn to the success colour. */
  success?: boolean;
  length?: number;
  /** Read by assistive technology for the whole row. */
  label: string;
  pasteLabel: string;
  testID?: string;
}

/**
 * One box per digit (docs/132). A single hidden input underneath does the typing, so the keyboard's one-time-code
 * suggestion, long-press Paste and accessibility all behave as for any field; the boxes only draw it. A code copied
 * elsewhere (WhatsApp's "Copy code" button) is offered back with one tap when the app returns to the front — read only
 * when that tap asks for it, so iOS shows its paste permission at a moment the person chose.
 */
export function CodeBoxes({ value, onChange, onComplete, error = false, busy = false, success = false, length = 6, label, pasteLabel, testID }: CodeBoxesProps) {
  const colors = useColors();
  const reduceMotion = useReduceMotionSetting();
  const input = useRef<TextInputInstance>(null);
  const [focused, setFocused] = useState(false);
  const [clipboardHasText, setClipboardHasText] = useState(false);

  const pops = useRef(Array.from({ length }, () => new Animated.Value(1))).current;
  const shake = useRef(new Animated.Value(0)).current;
  const caret = useRef(new Animated.Value(1)).current;
  const previous = useRef(value);

  // A digit that arrives springs into its box; one taken away simply goes.
  useEffect(() => {
    const before = previous.current;
    previous.current = value;
    if (reduceMotion || value.length <= before.length) return;
    for (let i = before.length; i < value.length && i < length; i++) {
      pops[i].setValue(0.55);
      Animated.spring(pops[i], { toValue: 1, friction: 5, tension: 220, useNativeDriver: true }).start();
    }
  }, [value, length, pops, reduceMotion]);

  // A refused code shakes the row once.
  useEffect(() => {
    if (!error || reduceMotion) return;
    shake.setValue(0);
    Animated.sequence(
      [10, -10, 7, -7, 3, 0].map((toValue) => Animated.timing(shake, { toValue, duration: 45, easing: Easing.linear, useNativeDriver: true })),
    ).start();
  }, [error, shake, reduceMotion]);

  // The caret blinks in the box that takes the next digit.
  useEffect(() => {
    if (!focused || reduceMotion) {
      caret.setValue(1);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(caret, { toValue: 0, duration: 450, delay: 350, useNativeDriver: true }),
        Animated.timing(caret, { toValue: 1, duration: 450, useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [focused, caret, reduceMotion]);

  // Back from WhatsApp with a copied code: say there is something to paste, without reading it.
  useEffect(() => {
    let live = true;
    const check = () =>
      void Clipboard.hasStringAsync()
        .then((has) => live && setClipboardHasText(has))
        .catch(() => undefined);
    check();
    const sub = AppState.addEventListener('change', (s) => s === 'active' && check());
    return () => {
      live = false;
      sub.remove();
    };
  }, []);

  function take(text: string) {
    if (busy) return;
    const digits = text.replace(/\D/g, '').slice(0, length);
    onChange(digits);
    if (digits.length === length) onComplete(digits);
  }

  async function paste() {
    const found = codeIn(await Clipboard.getStringAsync().catch(() => ''), length);
    if (found) take(found);
    else input.current?.focus();
  }

  const active = Math.min(value.length, length - 1);

  return (
    <View style={styles.wrap} testID={testID}>
      <Animated.View style={[styles.row, { transform: [{ translateX: shake }] }]}>
        {Array.from({ length }, (_, i) => {
          const digit = value[i] ?? '';
          const isActive = focused && !busy && i === active && value.length < length;
          const borderColor = success
            ? colors.intent.success.solid
            : error
            ? colors.intent.danger.solid
            : isActive
              ? colors.border.focus
              : digit
                ? colors.text.secondary
                : colors.border.default;
          return (
            <View
              key={i}
              style={[
                styles.box,
                {
                  borderColor,
                  borderWidth: isActive || error || success ? 2 : 1.5,
                  backgroundColor: digit ? colors.surface.card : colors.surface.sunken,
                  opacity: busy && !success ? 0.6 : 1,
                },
                isActive ? { shadowColor: colors.border.focus, shadowOpacity: 0.35, shadowRadius: 8, shadowOffset: { width: 0, height: 0 } } : null,
              ]}
            >
              {digit ? (
                <Animated.Text style={[styles.digit, { color: colors.text.primary, transform: [{ scale: pops[i] }], opacity: pops[i].interpolate({ inputRange: [0.55, 1], outputRange: [0.2, 1] }) }]}>
                  {digit}
                </Animated.Text>
              ) : isActive ? (
                <Animated.View style={[styles.caret, { backgroundColor: colors.border.focus, opacity: caret }]} />
              ) : null}
            </View>
          );
        })}
        <TextInput
          ref={input}
          value={value}
          onChangeText={take}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          keyboardType="number-pad"
          textContentType="oneTimeCode"
          autoComplete={Platform.OS === 'android' ? 'sms-otp' : 'one-time-code'}
          maxLength={length}
          autoFocus
          editable={!busy}
          caretHidden
          selectionColor="transparent"
          accessibilityLabel={label}
          style={[StyleSheet.absoluteFill, styles.hidden, NO_NATIVE_OUTLINE]}
          {...APP_FIELD_MARKER}
          testID={testID ? `${testID}-input` : undefined}
        />
      </Animated.View>

      {clipboardHasText && value.length < length && !busy ? (
        <Pressable onPress={() => void paste()} accessibilityRole="button" style={styles.paste} hitSlop={8}>
          <ClipboardPaste size={16} color={colors.brand[600]} />
          <Text variant="labelStrong" style={{ color: colors.brand[600] }}>
            {pasteLabel}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: space.md, alignItems: 'center' },
  row: { flexDirection: 'row', gap: space.sm, justifyContent: 'center', alignSelf: 'stretch' },
  box: { flex: 1, maxWidth: 52, aspectRatio: 0.84, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  digit: { fontSize: 26, lineHeight: 32, fontWeight: '700', fontVariant: ['tabular-nums'] },
  caret: { width: 2, height: 26, borderRadius: 1 },
  // Present and tappable (paste, the keyboard's code suggestion), never seen.
  hidden: { color: 'transparent', backgroundColor: 'transparent', fontSize: 1, opacity: Platform.OS === 'web' ? 0.01 : 0.02 },
  paste: { flexDirection: 'row', alignItems: 'center', gap: space.xs, paddingVertical: space.xs },
});
