// The assistant pass on screen (rules in ../logic/pass).
//
//   PassStatus  one line under the header: answers left and time left.
//   PassPanel   in place of the message box while a pass is needed: the notice
//               with Agree, "not enough money" with Fund wallet, or "could not
//               check" with Try again.
//
// The button stays outside the part that scrolls, so it is always in view on a
// small phone with large text.

import React from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { AssistantController } from '../logic/controller';
import { naira } from '../logic/format';
import { passGate, passLowText, passNoticeLines, passStatusText, termsOf, type PassState } from '../logic/pass';
import { useI18n } from './i18n';
import { Text } from './Text';
import { useAssistantTheme } from './theme';

export function PassStatus({ pass, now }: { pass: PassState; now: number }) {
  const { colors, fonts } = useAssistantTheme();
  const { t } = useI18n();
  const text = passStatusText(pass, now, t);
  if (!text) return null;
  return (
    <View style={[styles.status, { backgroundColor: colors.accent }]}>
      <Ionicons name="time-outline" size={14} color={colors.primary} />
      <Text style={[styles.statusText, { fontFamily: fonts.medium, color: colors.primary }]}>{text}</Text>
    </View>
  );
}

const ICONS = ['pricetag-outline', 'wallet-outline', 'checkmark-circle-outline', 'card-outline'] as const;

export interface PassPanelProps {
  controller: AssistantController;
  pass: PassState;
  now: number;
  /** Opens the host app's wallet. Without it the button is not shown. */
  onFundWallet?: () => void;
  /** Free space kept under the button (the phone's bottom edge). */
  bottomInset?: number;
}

/** Nothing when a message may be sent. */
export function PassPanel({ controller, pass, now, onFundWallet, bottomInset = 8 }: PassPanelProps) {
  const { colors, fonts } = useAssistantTheme();
  const { t, l } = useI18n();
  const { height } = useWindowDimensions();
  const gate = passGate(pass, now);
  if (gate === 'open') return null;
  const { info } = pass;
  const box = [styles.box, { borderTopColor: colors.greyLight, backgroundColor: colors.white, paddingBottom: bottomInset }];
  const body = [styles.body, { fontFamily: fonts.regular, color: colors.black }];
  const note = [styles.note, { fontFamily: fonts.medium, color: colors.greyDark }];
  const title = [styles.title, { fontFamily: fonts.heading ?? fonts.bold, color: colors.black }];

  if (gate === 'checking') {
    return (
      <View style={[box, styles.checking]} accessibilityLiveRegion="polite">
        <ActivityIndicator size="small" color={colors.primary} />
        <Text style={note}>{t('pass.checking')}</Text>
      </View>
    );
  }

  const button = (label: string, onPress: () => void) => (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      style={({ pressed }) => [styles.button, { backgroundColor: colors.primary, opacity: pressed ? 0.85 : 1 }]}
    >
      <Text style={[styles.buttonText, { fontFamily: fonts.bold, color: colors.white }]}>{label}</Text>
    </Pressable>
  );

  return (
    <View style={box}>
      <ScrollView persistentScrollbar style={{ flexGrow: 0, maxHeight: height * 0.6 }} contentContainerStyle={styles.content} accessibilityLiveRegion="polite">
        {gate === 'agree' && info ? (
          <>
            <Text accessibilityRole="header" style={title}>{t('pass.title')}</Text>
            {pass.refused ? <Text style={note}>{t('pass.refused')}</Text> : null}
            {passNoticeLines(info, t).map((line, i) => (
              <View key={ICONS[i]} style={styles.point}>
                <Ionicons name={ICONS[i]} size={18} color={colors.primary} style={styles.icon} />
                <Text style={[body, i === 0 && { fontFamily: fonts.bold }]}>{line}</Text>
              </View>
            ))}
            {pass.held && !pass.refused ? <Text style={note}>{t('pass.held')}</Text> : null}
          </>
        ) : gate === 'low_balance' && info ? (
          <>
            <Text accessibilityRole="header" style={title}>{t('pass.lowTitle')}</Text>
            <Text style={body}>{passLowText(info, t)}</Text>
          </>
        ) : (
          <>
            <Text accessibilityRole="header" style={title}>{t('pass.checkFailed')}</Text>
            {pass.error ? <Text style={body}>{l(pass.error)}</Text> : null}
          </>
        )}
      </ScrollView>
      {gate === 'agree' && info
        ? button(t('pass.agree', { price: naira(info.price) }), () => void controller.acceptPass(termsOf(info)))
        : gate === 'low_balance'
          ? onFundWallet && button(t('pass.fund'), onFundWallet)
          : button(t('pass.retry'), () => void controller.refreshPass())}
    </View>
  );
}

const styles = StyleSheet.create({
  status: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 16, paddingVertical: 8 },
  statusText: { flex: 1, fontSize: 13, lineHeight: 18 },
  box: { borderTopWidth: 1, paddingHorizontal: 16, paddingTop: 14, gap: 12 },
  checking: { flexDirection: 'row', alignItems: 'center', minHeight: 62 },
  content: { gap: 10 },
  title: { fontSize: 18, lineHeight: 24 },
  point: { flexDirection: 'row', gap: 10 },
  icon: { marginTop: 2 },
  body: { flexShrink: 1, fontSize: 15, lineHeight: 22 },
  note: { flexShrink: 1, fontSize: 14, lineHeight: 20 },
  button: { minHeight: 52, borderRadius: 16, paddingHorizontal: 12, paddingVertical: 12, alignItems: 'center', justifyContent: 'center' },
  buttonText: { fontSize: 16, lineHeight: 20, textAlign: 'center' },
});
