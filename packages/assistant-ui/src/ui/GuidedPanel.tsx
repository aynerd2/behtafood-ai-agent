// Guided mode's panel: a small bar while the assistant works (screens move
// beneath it), expanding to a sheet for the approval card and for any
// question or choice. Stop is always on screen.

import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Animated, Dimensions, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { latestChoicePrompt, timelineRows } from '../logic/conversation';
import type { AssistantController } from '../logic/controller';
import { choicesText, plainReply } from '../logic/format';
import { guidedLayout, type GuideMode, type GuideSession } from '../logic/guidedMode';
import { passGate } from '../logic/pass';
import { latestTrackingLabel, openDelay } from '../logic/tracking';
import { TrackingCard } from './TrackingCard';
import { ApprovalCard } from './ApprovalCard';
import { ChoiceChips } from './Cards';
import { useAssistantState, useNow } from './hooks';
import { AssistantI18nProvider, useI18n } from './i18n';
import { ModeToggle } from './ModeToggle';
import { PassPanel, PassStatus } from './PassPanel';
import { PhotoButton, PhotoPreview } from './PhotoAttach';
import { Text, TextInput } from './Text';
import { useAssistantTheme } from './theme';


export interface GuidedPanelProps {
  controller: AssistantController;
  session: GuideSession;
  onModeChange: (m: GuideMode) => void;
  onClose: () => void;
  onOpenOrder?: (orderId: string) => void;
  /** Opens the host app's wallet, to add money for the assistant pass. */
  onFundWallet?: () => void;
  /** Dishes flying into the AI's cart (key changes per animation). */
  fly?: { key: string; label: string } | null;
}

export function GuidedPanel(props: GuidedPanelProps) {
  const state = useAssistantState(props.controller);
  return (
    <AssistantI18nProvider language={state.language}>
      <GuidedPanelBody {...props} />
    </AssistantI18nProvider>
  );
}

function GuidedPanelBody({ controller, session, onModeChange, onClose, onOpenOrder, onFundWallet, fly }: GuidedPanelProps) {
  const { t, l } = useI18n();
  const SUGGESTIONS = [t('chip.2'), t('chip.1')];
  const { colors, fonts } = useAssistantTheme();
  const insets = useSafeAreaInsets();
  const state = useAssistantState(controller);
  const now = useNow(15_000);
  const [draft, setDraft] = useState('');
  const [photo, setPhoto] = useState<string | null>(null);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  const auto = guidedLayout(state, now);
  const canWrite = passGate(state.pass, now) === 'open';
  const sheet = auto === 'sheet' || expanded || !canWrite;
  const turn = state.turns.at(-1);
  const prompt = latestChoicePrompt(state);
  const lastCart = turn?.carts.at(-1);
  // The order being tracked (the latest placed one). Tracking never moves screens:
  // the real tracking screen stays open beneath the bar.
  const placedIds = (turn?.proposalIds ?? []).map((id) => state.cards[id]?.order?.orderId).filter((x): x is string => !!x);
  const track = placedIds.length ? state.tracking[placedIds.at(-1)!] : undefined;

  // A message that waited for the pass goes back in the box, for the customer to send.
  useEffect(() => {
    if (!canWrite || state.busy) return;
    const held = controller.takeHeld();
    if (!held) return;
    setDraft((d) => d || held.text);
    setPhoto((p) => p ?? held.photo ?? null);
  }, [canWrite, state.busy, state.pass.held, controller]);

  // A new message collapses a manually expanded sheet back to the bar.
  useEffect(() => controller.onActivity((a) => a.type === 'turn_started' && setExpanded(false)), [controller]);

  const status = session.status;
  const working = turn && (turn.status === 'sending' || turn.status === 'running');
  const stepLabel =
    status === 'paused'
      ? t('guided.paused')
      : status === 'stopped'
        ? t('guided.stopped')
        : track && !working
          ? l(openDelay(track)?.message ?? latestTrackingLabel(track))
          : session.current?.label ? l(session.current.label) : working ? t('row.working') : t('guided.idle');

  const send = (text: string) => {
    if ((!text.trim() && !photo) || state.busy) return;
    setDraft('');
    setPhoto(null);
    void controller.send(text, photo ?? undefined);
  };

  const controls = (
    <View style={styles.controls}>
      <ModeToggle mode="guided" onChange={onModeChange} compact />
      {status === 'paused' ? (
        <SmallButton icon="play" label={t('guided.resume')} onPress={() => session.resume()} />
      ) : status === 'stopped' ? null : (
        <SmallButton icon="stop" label={t('guided.stop')} danger onPress={() => session.stop()} />
      )}
      <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel={t('chat.close')} hitSlop={10}>
        <Ionicons name="close" size={22} color={colors.greyDark} />
      </Pressable>
    </View>
  );

  const barLine = (
    <Pressable
      onPress={() => setExpanded((e) => !e)}
      accessibilityRole="button"
      accessibilityLabel={sheet ? t('guided.collapse') : t('guided.expand')}
      style={styles.stepRow}
    >
      {working && status === 'navigating' ? (
        <ActivityIndicator size="small" color={colors.primary} />
      ) : (
        <Ionicons name={status === 'paused' ? 'pause-circle' : status === 'stopped' ? 'stop-circle' : 'sparkles'} size={18} color={status === 'stopped' ? colors.error : colors.primary} />
      )}
      <Text numberOfLines={2} style={[styles.stepText, { fontFamily: fonts.medium, color: colors.black }]}>
        {stepLabel}
      </Text>
      <Ionicons name={sheet ? 'chevron-down' : 'chevron-up'} size={18} color={colors.greyMedium} />
    </Pressable>
  );

  return (
    <>
      {fly ? <CartFly key={fly.key} label={fly.label} /> : null}
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={[styles.dock, { paddingBottom: Math.max(insets.bottom, 8) }]}
        pointerEvents="box-none"
      >
        <View style={[styles.panel, { backgroundColor: colors.white, borderColor: colors.greyLight }, sheet && { maxHeight: Dimensions.get('window').height * 0.7 }]}>
          <View style={styles.header}>
            <Text style={[styles.title, { fontFamily: fonts.bold, color: colors.black }]}>{t('chat.title')}</Text>
            {controls}
          </View>
          {barLine}
          <PassStatus pass={state.pass} now={now} />
          {lastCart ? (
            <Text numberOfLines={2} style={[styles.cartLine, { fontFamily: fonts.regular, color: colors.greyDark }]}>
              <Ionicons name="cart-outline" size={12} color={colors.primary} /> {t('guided.aiCart')}{' '}
              {lastCart.items.map((i) => `${i.quantity} x ${i.name}${i.choices?.length ? ` (${choicesText(i.choices)})` : ''}`).join(', ')}
            </Text>
          ) : null}

          {sheet ? (
            <>
              <ScrollView style={styles.sheetScroll} contentContainerStyle={styles.sheetContent} keyboardShouldPersistTaps="handled">
                {!turn ? (
                  <View style={styles.suggestions}>
                    {SUGGESTIONS.map((s) => (
                      <Pressable key={s} onPress={() => send(s)} style={[styles.suggestion, { borderColor: colors.greyLight, backgroundColor: colors.offWhite }]}>
                        <Text style={{ fontFamily: fonts.medium, color: colors.black, fontSize: 14 }}>{s}</Text>
                      </Pressable>
                    ))}
                  </View>
                ) : null}
                {turn ? (
                  <Text style={[styles.you, { fontFamily: fonts.medium, color: colors.greyDark }]} numberOfLines={2}>
                    You: {turn.userText}{turn.photo ? ' (with a photo)' : ''}
                  </Text>
                ) : null}
                {turn?.error ? <Text style={{ color: colors.error, fontFamily: fonts.regular, fontSize: 14 }}>{turn.error.message}</Text> : null}
                {turn?.reply ? <Text style={[styles.reply, { fontFamily: fonts.regular, color: colors.black }]}>{plainReply(turn.reply)}</Text> : null}
                {turn?.proposalIds.map((id) => {
                  const card = state.cards[id];
                  if (!card) return null;
                  return (
                    <ApprovalCard
                      key={id}
                      card={card}
                      now={now}
                      onApprove={() => void controller.approve(id)}
                      onCancel={() => void controller.cancel(id)}
                      onAskAgain={() => void controller.askAgain(id)}
                      onOpenOrder={onOpenOrder}
                    />
                  );
                })}
                {prompt ? <ChoiceChips prompt={prompt} disabled={state.busy} onPick={(o) => void controller.pickChoice(o)} /> : null}
                {track ? <TrackingCard tracking={track} onRemind={(p) => void controller.remind(track.orderId, p)} /> : null}
                {turn && timelineRows(turn, state.cards, now).some((r) => r.status === 'failed') ? (
                  <Text style={[styles.hint, { fontFamily: fonts.regular, color: colors.greyMedium }]}>{t('guided.switchHint')}</Text>
                ) : null}
              </ScrollView>
              {canWrite ? (
              <>
              {photo ? <PhotoPreview photo={photo} onRemove={() => setPhoto(null)} /> : null}
              {photoError ? <Text style={{ color: colors.error, fontFamily: fonts.regular, fontSize: 12, paddingBottom: 6 }}>{photoError}</Text> : null}
              <View style={[styles.inputRow, { borderTopColor: colors.greyLight }]}>
                <PhotoButton
                  disabled={state.busy}
                  onPhoto={(p) => {
                    setPhoto(p);
                    setPhotoError(null);
                  }}
                  onError={setPhotoError}
                />
                <TextInput
                  value={draft}
                  onChangeText={setDraft}
                  placeholder={state.busy ? t('chat.placeholderBusy') : t('guided.placeholder')}
                  placeholderTextColor={colors.greyMedium}
                  editable={!state.busy}
                  style={[styles.input, { fontFamily: fonts.regular, color: colors.black, backgroundColor: colors.offWhite, borderColor: colors.greyLight }]}
                  onSubmitEditing={() => send(draft)}
                  returnKeyType="send"
                  accessibilityLabel={t('chat.messageLabel')}
                />
                <Pressable
                  onPress={() => send(draft)}
                  disabled={state.busy || (!draft.trim() && !photo)}
                  accessibilityRole="button"
                  accessibilityLabel={t('buttons.send')}
                  style={[styles.send, { backgroundColor: colors.primary, opacity: state.busy || (!draft.trim() && !photo) ? 0.4 : 1 }]}
                >
                  <Ionicons name="arrow-up" size={18} color={colors.white} />
                </Pressable>
              </View>
              </>
              ) : (
                <PassPanel controller={controller} pass={state.pass} now={now} onFundWallet={onFundWallet} />
              )}
            </>
          ) : null}
        </View>
      </KeyboardAvoidingView>
    </>
  );
}

function SmallButton({ icon, label, onPress, danger }: { icon: 'stop' | 'play'; label: string; onPress: () => void; danger?: boolean }) {
  const { colors, fonts } = useAssistantTheme();
  const tint = danger ? colors.error : colors.primary;
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} style={[styles.small, { borderColor: tint }]} hitSlop={6}>
      <Ionicons name={icon} size={12} color={tint} />
      <Text style={{ color: tint, fontFamily: fonts.semibold, fontSize: 12 }}>{label}</Text>
    </Pressable>
  );
}

/** A dish label gliding down into the AI's cart (shown on the bar). Display only. */
function CartFly({ label }: { label: string }) {
  const { colors, fonts } = useAssistantTheme();
  const { t: tr, l } = useI18n();
  const t = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(t, { toValue: 1, duration: 1100, useNativeDriver: true }).start();
  }, [t]);
  const { height } = Dimensions.get('window');
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        styles.fly,
        { backgroundColor: colors.primary, top: height * 0.4 },
        {
          opacity: t.interpolate({ inputRange: [0, 0.15, 0.8, 1], outputRange: [0, 1, 1, 0] }),
          transform: [
            { translateY: t.interpolate({ inputRange: [0, 1], outputRange: [0, height * 0.45] }) },
            { scale: t.interpolate({ inputRange: [0, 1], outputRange: [1, 0.6] }) },
          ],
        },
      ]}
    >
      <Text numberOfLines={1} style={{ color: colors.white, fontFamily: fonts.semibold, fontSize: 13 }}>
        ＋ {l(label)} → {tr('guided.aiCart').replace(/:$/, '')}
      </Text>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  dock: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: 10 },
  panel: {
    borderWidth: 1,
    borderRadius: 18,
    paddingHorizontal: 12,
    paddingTop: 10,
    paddingBottom: 8,
    shadowColor: '#000',
    shadowOpacity: 0.18,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 10,
  },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  title: { fontSize: 14, flexShrink: 1 },
  controls: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  stepRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 8 },
  stepText: { flex: 1, fontSize: 13, lineHeight: 18 },
  cartLine: { fontSize: 12, lineHeight: 16, marginBottom: 4 },
  sheetScroll: { flexGrow: 0 },
  sheetContent: { paddingBottom: 8, gap: 6 },
  suggestions: { gap: 8 },
  suggestion: { borderWidth: 1, borderRadius: 12, paddingVertical: 10, paddingHorizontal: 12 },
  you: { fontSize: 12 },
  reply: { fontSize: 14, lineHeight: 20 },
  hint: { fontSize: 12 },
  inputRow: { flexDirection: 'row', alignItems: 'center', gap: 8, borderTopWidth: 1, paddingTop: 8 },
  input: { flex: 1, height: 40, borderWidth: 1, borderRadius: 20, paddingHorizontal: 12, fontSize: 14 },
  send: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  small: { flexDirection: 'row', alignItems: 'center', gap: 4, borderWidth: 1, borderRadius: 999, paddingVertical: 4, paddingHorizontal: 9 },
  fly: { position: 'absolute', alignSelf: 'center', left: 40, right: 40, borderRadius: 999, paddingVertical: 8, paddingHorizontal: 14, alignItems: 'center', zIndex: 50, elevation: 12 },
});
