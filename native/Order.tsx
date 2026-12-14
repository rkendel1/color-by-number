/**
 * "Order a print": turn the person's finished picture, or the original photo it was made from, into a print, card or
 * canvas that is made and shipped to them. One screen to choose, one tap to pay (Stripe's page, in the browser: physical
 * goods are paid outside in-app purchase, App Review Guideline 3.1.3(e)), and a status screen with tracking.
 *
 * Nothing leaves the phone until "Continue to payment". Vendor names never appear here: the server chooses the maker.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Alert, AppState, Image, Pressable, ScrollView, StyleSheet, Switch, Text, View } from "react-native";
import * as Linking from "expo-linking";
import { useAction, useQueryState, type ResultOf } from "@feltdb/feltkit/native";
import { api } from "../feltkit/_generated/api";
import { describe } from "../shared/rules";
import { importedPage, originalPhoto } from "./pictures";
import { loadProgress } from "./store";
import { useMono } from "./prefs";
import { findOrder, newClientKey, type LocalOrder, rememberOrder, sourceFor, uploadSource, useLocalOrders, type Source, type SourceInfo } from "./printOrders";
import { useNav } from "./nav";
import { Header, PrimaryButton, Thumbnail } from "./ui";
import { C } from "./theme";

type Offer = ResultOf<typeof api.prints.offer>;
type OrderView = ResultOf<typeof api.prints.refresh>;

export function OrderScreen({ pictureId }: { pictureId: string }) {
  const nav = useNav();
  const mono = useMono();
  const page = useMemo(() => importedPage(pictureId), [pictureId]);
  const finished = useMemo(() => {
    const p = loadProgress(pictureId);
    return !!page && !!p && p.filled.length >= page.regions.length;
  }, [page, pictureId]);
  const hasPhoto = useMemo(() => originalPhoto(pictureId) !== null, [pictureId]);
  const catalog = useQueryState(api.prints.catalog);
  const offer = useAction(api.prints.offer);
  const start = useAction(api.prints.start);
  const checkout = useAction(api.prints.checkout);

  const [source, setSource] = useState<Source>(finished ? "artwork" : "photo");
  const [group, setGroup] = useState("wall");
  const [category, setCategory] = useState("fine-art");
  const [variantId, setVariantId] = useState<string | null>(null);
  const [country, setCountry] = useState("US");
  const [info, setInfo] = useState<SourceInfo | null>(null);
  const [quote, setQuote] = useState<Offer | null>(null);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [acknowledged, setAcknowledged] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  const cat = catalog.data;
  const categories = (cat?.categories ?? []).filter((c) => c.group === group);
  const current = cat?.categories.find((c) => c.id === category) ?? null;
  const variants = (cat?.variants ?? []).filter((v) => v.category === category);
  const variant = variants.find((v) => v.id === variantId) ?? variants[0] ?? null;

  useEffect(() => {
    let live = true;
    setInfo(null);
    void sourceFor(pictureId, source).then((i) => live && setInfo(i));
    return () => void (live = false);
  }, [pictureId, source]);

  useEffect(() => {
    setQuote(null);
    setQuoteError(null);
    setAcknowledged(false);
    if (!cat?.open || !variant || !info) return;
    // A newer run cancels this one (useAction); only the latest answer may land.
    let live = true;
    const timer = setTimeout(() => {
      offer
        .run({ variantId: variant.id, countryCode: country, source, width: info.width, height: info.height })
        .then(
          (q) => live && setQuote(q),
          (e: unknown) => live && setQuoteError(describe(e)),
        );
    }, 250);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [cat?.open, variant?.id, country, source, info?.width, info?.height]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!page) return <Plain title="Make it real" text="This picture isn't on this device any more." />;
  if (catalog.isLoading && !cat) return <Plain title="Make it real" busy />;
  if (!cat) return <Plain title="Make it real" text="Can't reach Color Anything right now. Check your connection and try again." />;
  if (!cat.open) return <Plain title="Make it real" text="Ordering isn't available yet. Your pictures stay right here on your phone." />;

  const pay = async () => {
    if (!variant || !quote?.available || !info) return;
    try {
      setBusy("Preparing your order…");
      const started = await start.run({ clientKey: newClientKey(), variantId: variant.id, countryCode: country, source, contentType: info.contentType, acknowledgeLowQuality: acknowledged });
      await rememberOrder({ orderId: started.orderId, token: started.token, label: `${current?.title ?? "Print"}, ${variant.label}`, pictureId, createdAt: new Date().toISOString() });
      setBusy(source === "photo" ? "Sending your photo…" : "Sending your picture…");
      await uploadSource(pictureId, source, started.uploadUrl, started.uploadHeaders);
      setBusy("Getting your print ready…");
      const { checkoutUrl } = await checkout.run({ orderId: started.orderId, token: started.token });
      nav.push({ name: "orderStatus", orderId: started.orderId });
      await Linking.openURL(checkoutUrl);
    } catch (e) {
      Alert.alert("Couldn't place the order", describe(e));
    } finally {
      setBusy(null);
    }
  };

  // The picture's shape on the product: wall art turns to suit the picture; a mug, a case or a cushion has a way up.
  const landscape = quote?.landscape ?? (info ? info.width > info.height : false);
  const ratio = !variant ? 1 : variant.shape ? variant.shape.width / variant.shape.height : landscape ? variant.longIn / variant.shortIn : variant.shortIn / variant.longIn;
  const photo = source === "photo" ? originalPhoto(pictureId) : null;
  const canPay = !!quote?.available && (!quote.needsAcknowledgement || acknowledged) && !busy;

  return (
    <View style={s.fill}>
      <Header title="Make it real" subtitle={page.title} />
      <ScrollView contentContainerStyle={s.body}>
        {cat.test ? <Text style={s.test}>Test mode: nothing will be printed or charged.</Text> : null}

        <Text style={s.section}>What to print</Text>
        <View style={s.row}>
          <Choice on={source === "artwork"} disabled={!finished} title="Your picture" sub={finished ? "As you colored it" : "Finish coloring first"} onPress={() => setSource("artwork")} />
          <Choice on={source === "photo"} disabled={!hasPhoto} title="Your photo" sub={hasPhoto ? "The original photo" : "Not kept on this phone"} onPress={() => setSource("photo")} />
        </View>

        <Text style={s.section}>Make it a</Text>
        <View style={s.groups} accessibilityRole="tablist">
          {cat.groups.map((g) => (
            <Pressable
              key={g.id}
              onPress={() => {
                const first = cat.categories.find((c) => c.group === g.id);
                setGroup(g.id);
                if (first && current?.group !== g.id) (setCategory(first.id), setVariantId(null));
              }}
              style={[s.group, g.id === group && s.groupOn]}
              accessibilityRole="tab"
              accessibilityState={{ selected: g.id === group }}
            >
              <Text style={[s.groupText, g.id === group && s.groupTextOn]}>{g.title}</Text>
            </Pressable>
          ))}
        </View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.chips}>
          {categories.map((c) => (
            <Chip key={c.id} label={c.title} on={c.id === category} onPress={() => (setCategory(c.id), setVariantId(null))} />
          ))}
        </ScrollView>
        <Text style={s.muted}>{current?.blurb}</Text>

        <Text style={s.section}>{current?.choose ?? "Size"}</Text>
        <View style={s.gap}>
          {variants.map((v) => (
            <Pressable key={v.id} onPress={() => setVariantId(v.id)} style={[s.option, v.id === variant?.id && s.optionOn]} accessibilityRole="radio" accessibilityState={{ checked: v.id === variant?.id }}>
              <Text style={s.optionTitle}>
                {v.label}
                {v.detail ? ` · ${v.detail}` : ""}
              </Text>
              <Text style={s.muted}>{v.from}</Text>
            </Pressable>
          ))}
        </View>

        <Text style={s.section}>Ship to</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.chips}>
          {cat.countries.map((c) => (
            <Chip key={c.code} label={c.name} on={c.code === country} onPress={() => setCountry(c.code)} />
          ))}
        </ScrollView>

        <Text style={s.section}>Preview{variant?.bothSides ? " · on both sides" : ""}</Text>
        <View style={s.previewWrap}>
          {/* The print's shape, filled the way it will be printed: centred, edges trimmed to fit. */}
          <View style={[s.preview, { aspectRatio: ratio }]}>
            {photo ? (
              <Image source={{ uri: photo.file.uri }} style={StyleSheet.absoluteFill} resizeMode="cover" accessibilityLabel="Your photo as it will be printed" />
            ) : (
              <CoverThumb page={page} mono={mono} ratio={ratio} />
            )}
          </View>
        </View>

        {!info ? (
          <Text style={s.warn}>{source === "photo" ? "This photo can't be printed (only JPEG and PNG photos can)." : "This picture can't be printed."}</Text>
        ) : quoteError ? (
          <Text style={s.warn}>{quoteError}</Text>
        ) : !quote ? (
          <ActivityIndicator style={{ marginVertical: 16 }} />
        ) : (
          <View style={s.priceBox}>
            <Text style={quote.quality === "great" || quote.quality === "good" ? s.muted : s.warnText}>{quote.message}</Text>
            {quote.available && quote.total ? (
              <>
                <Line label={current?.group === "wall" ? "Print" : (current?.title ?? "Item")} value={quote.item!} />
                <Line label="Shipping" value={quote.shipping!} />
                <Line label="Total" value={quote.total} bold />
                <Text style={s.small}>{quote.taxIncluded ? "Any sales tax is added at checkout." : ""}</Text>
                {quote.productionDays ? <Text style={s.small}>Made in {quote.productionDays[0] === quote.productionDays[1] ? quote.productionDays[0] : `${quote.productionDays[0]}–${quote.productionDays[1]}`} business days, then shipped to you with tracking.</Text> : null}
              </>
            ) : null}
            {quote.needsAcknowledgement ? (
              <View style={s.ack}>
                <Text style={[s.fill, s.ink]}>I understand it may look soft</Text>
                <Switch value={acknowledged} onValueChange={setAcknowledged} accessibilityLabel="I understand the print may look soft" />
              </View>
            ) : null}
          </View>
        )}

        {busy ? (
          <View style={s.busy}>
            <ActivityIndicator />
            <Text style={s.muted}>{busy}</Text>
          </View>
        ) : (
          <PrimaryButton label="Continue to payment" disabled={!canPay} onPress={() => void pay()} />
        )}
        <Text style={s.small}>
          {source === "photo" ? "Your photo" : "Your picture"} is sent only to make this order, and deleted from our storage once the printer has it. Payment is
          handled securely by Stripe; we never see your card.
        </Text>
      </ScrollView>
    </View>
  );
}

/** The picture scaled to cover a frame of `ratio`, centred: exactly the part that will be printed. */
function CoverThumb({ page, mono, ratio }: { page: NonNullable<ReturnType<typeof importedPage>>; mono: boolean; ratio: number }) {
  const [box, setBox] = useState<{ width: number; height: number } | null>(null);
  const pageRatio = page.width / page.height;
  const width = box ? (pageRatio > ratio ? box.height * pageRatio : box.width) : 0;
  return (
    <View style={[StyleSheet.absoluteFill, s.clip]} onLayout={(e) => setBox(e.nativeEvent.layout)}>
      {box ? (
        <View style={{ position: "absolute", left: (box.width - width) / 2, top: (box.height - width / pageRatio) / 2 }}>
          <Thumbnail page={page} filled={null} width={width} mono={mono} />
        </View>
      ) : null}
    </View>
  );
}

/** The person's print orders, each with where it is now: what's in the Orders tab, and behind About → Your print orders. */
export function OrdersScreen() {
  return (
    <View style={s.fill}>
      <Header title="Your print orders" />
      <OrdersList />
    </View>
  );
}

/** The Orders tab (the tab bar already keeps clear of the status bar, so no header here). */
export function OrdersTab() {
  return (
    <View style={[s.fill, { backgroundColor: C.paper }]}>
      <Text style={s.tabTitle} accessibilityRole="header">
        Your print orders
      </Text>
      <OrdersList />
    </View>
  );
}

function OrdersList() {
  const orders = useLocalOrders();
  return (
    <ScrollView contentContainerStyle={s.body}>
      {orders.length === 0 ? <Text style={s.muted}>No orders yet. Finish one of your own pictures and choose "Prints & gifts". Your orders and their tracking show up here.</Text> : null}
      {orders.map((o) => (
        <OrderRow key={o.orderId} order={o} />
      ))}
    </ScrollView>
  );
}

/** One order, brought up to date when shown and whenever the app comes back to the front. */
function OrderRow({ order }: { order: LocalOrder }) {
  const nav = useNav();
  const refresh = useAction(api.prints.refresh);
  const [view, setView] = useState<OrderView | null>(null);
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    let live = true;
    const load = () =>
      refresh.run({ orderId: order.orderId, token: order.token }).then(
        (v) => live && (setView(v), setOffline(false)),
        () => live && setOffline(true),
      );
    void load();
    const sub = AppState.addEventListener("change", (state) => state === "active" && void load());
    return () => {
      live = false;
      sub.remove();
    };
  }, [order.orderId]); // eslint-disable-line react-hooks/exhaustive-deps
  const tracking = view?.shipments.find((sh) => sh.trackingNumber);
  return (
    <Pressable style={s.orderRow} onPress={() => nav.push({ name: "orderStatus", orderId: order.orderId })} accessibilityRole="button" accessibilityLabel={`${order.label}, ${view?.title ?? "checking"}`}>
      <View style={s.line}>
        <Text style={[s.optionTitle, s.fill]} numberOfLines={1}>
          {order.label}
        </Text>
        <Text style={s.small}>{new Date(order.createdAt).toLocaleDateString()}</Text>
      </View>
      <Text style={view && ["needs_attention", "fulfillment_failed"].includes(view.state) ? s.warnText : s.status}>{view ? view.title : offline ? "Can't check right now" : "Checking…"}</Text>
      <Text style={s.small}>{tracking ? `${tracking.carrier ?? "Tracking"} ${tracking.trackingNumber}` : view?.next ?? view?.detail ?? ""}</Text>
    </Pressable>
  );
}

export function OrderStatusScreen({ orderId }: { orderId: string }) {
  const local = findOrder(orderId);
  const refresh = useAction(api.prints.refresh);
  const cancel = useAction(api.prints.cancel);
  const [order, setOrder] = useState<OrderView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const seq = useRef(0);
  const load = () => {
    if (!local) return;
    const mine = ++seq.current; // a newer refresh cancels this one; only the latest may land
    refresh.run({ orderId, token: local.token }).then(
      (o) => mine === seq.current && (setOrder(o), setError(null)),
      (e: unknown) => mine === seq.current && setError(describe(e)),
    );
  };
  useEffect(() => {
    load();
    // Coming back from Stripe's page (or from the background) checks again.
    const sub = AppState.addEventListener("change", (state) => state === "active" && load());
    return () => sub.remove();
  }, [orderId]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!local) return <Plain title="Your order" text="This order isn't on this device." />;
  const doCancel = () =>
    Alert.alert("Cancel this order?", "If it hasn't been made yet, you'll get a full refund.", [
      { text: "Keep it", style: "cancel" },
      {
        text: "Cancel order",
        style: "destructive",
        onPress: () => {
          setBusy(true);
          cancel
            .run({ orderId, token: local.token })
            .then(
              (r) => (setOrder(r.order), Alert.alert(r.ok ? "Cancelled" : "Can't cancel", r.message)),
              (e: unknown) => Alert.alert("Can't cancel", describe(e)),
            )
            .finally(() => setBusy(false));
        },
      },
    ]);

  return (
    <View style={s.fill}>
      <Header title="Your order" subtitle={local.label} />
      <ScrollView contentContainerStyle={s.body}>
        {error ? <Text style={s.warn}>{error}</Text> : null}
        {!order ? (
          <ActivityIndicator />
        ) : (
          <>
            {order.test ? <Text style={s.test}>Test order: nothing will be printed or charged.</Text> : null}
            <Text style={s.h1}>{order.title}</Text>
            <Text style={s.muted}>{order.detail}</Text>
            <View style={s.priceBox}>
              <Line label="Item" value={order.product} />
              <Line label="From" value={order.source === "photo" ? "Your photo" : "Your picture"} />
              {order.total ? <Line label="Total" value={order.total} bold /> : null}
            </View>
            {order.next ? (
              <View style={s.priceBox}>
                <Text style={s.optionTitle}>Tracking</Text>
                <Text style={s.muted}>{order.next}</Text>
              </View>
            ) : null}
            {order.shipments.map((sh, i) => (
              <View key={i} style={s.priceBox}>
                <Text style={s.optionTitle}>{sh.carrier ?? "Shipment"}</Text>
                {sh.trackingNumber ? <Text style={s.muted}>Tracking {sh.trackingNumber}</Text> : null}
                {sh.trackingUrl ? <PrimaryButton compact label="Track it" onPress={() => void Linking.openURL(sh.trackingUrl!)} /> : null}
              </View>
            ))}
            {order.checkoutUrl ? <PrimaryButton label="Finish payment" onPress={() => void Linking.openURL(order.checkoutUrl!)} /> : null}
            <PrimaryButton compact label={refresh.running ? "Checking…" : "Check again"} disabled={refresh.running} onPress={load} />
            {order.canCancel ? (
              <Pressable onPress={doCancel} disabled={busy} style={s.quiet} accessibilityRole="button">
                <Text style={s.cancel}>{busy ? "Cancelling…" : "Cancel order"}</Text>
              </Pressable>
            ) : null}
          </>
        )}
      </ScrollView>
    </View>
  );
}

function Plain({ title, text, busy }: { title: string; text?: string; busy?: boolean }) {
  return (
    <View style={s.fill}>
      <Header title={title} />
      <View style={s.center}>{busy ? <ActivityIndicator /> : <Text style={[s.muted, { textAlign: "center" }]}>{text}</Text>}</View>
    </View>
  );
}

function Choice({ on, disabled, title, sub, onPress }: { on: boolean; disabled: boolean; title: string; sub: string; onPress(): void }) {
  return (
    <Pressable onPress={onPress} disabled={disabled} style={[s.choice, on && s.optionOn, disabled && s.disabled]} accessibilityRole="radio" accessibilityState={{ checked: on, disabled }}>
      <Text style={s.optionTitle}>{title}</Text>
      <Text style={s.small}>{sub}</Text>
    </Pressable>
  );
}

function Chip({ label, on, onPress }: { label: string; on: boolean; onPress(): void }) {
  return (
    <Pressable onPress={onPress} style={[s.chip, on && s.chipOn]} accessibilityRole="radio" accessibilityState={{ checked: on }}>
      <Text style={[s.chipText, on && s.chipTextOn]}>{label}</Text>
    </Pressable>
  );
}

function Line({ label, value, bold }: { label: string; value: string; bold?: boolean }) {
  return (
    <View style={s.line}>
      <Text style={[s.muted, bold && s.bold]}>{label}</Text>
      <Text style={[s.ink, bold && s.bold]}>{value}</Text>
    </View>
  );
}

const s = StyleSheet.create({
  fill: { flex: 1 },
  body: { padding: 16, gap: 10, paddingBottom: 48, backgroundColor: C.paper, flexGrow: 1 },
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24, backgroundColor: C.paper },
  section: { fontSize: 15, fontWeight: "700", color: C.ink, marginTop: 10 },
  h1: { fontSize: 24, fontWeight: "700", color: C.ink },
  tabTitle: { fontSize: 28, fontWeight: "700", color: C.ink, paddingHorizontal: 16, paddingTop: 16 },
  status: { fontSize: 16, fontWeight: "600", color: C.accent },
  orderRow: { backgroundColor: C.card, borderRadius: 14, padding: 14, gap: 4 },
  muted: { color: C.muted, fontSize: 15 },
  small: { color: C.muted, fontSize: 13 },
  ink: { color: C.ink, fontSize: 15 },
  bold: { fontWeight: "700", color: C.ink },
  row: { flexDirection: "row", gap: 10 },
  gap: { gap: 8 },
  choice: { flex: 1, backgroundColor: C.card, borderRadius: 14, padding: 12, gap: 2, borderWidth: 2, borderColor: "transparent" },
  option: { backgroundColor: C.card, borderRadius: 14, padding: 12, flexDirection: "row", justifyContent: "space-between", alignItems: "center", borderWidth: 2, borderColor: "transparent" },
  optionOn: { borderColor: C.accent },
  optionTitle: { fontWeight: "600", color: C.ink, fontSize: 15 },
  disabled: { opacity: 0.4 },
  chips: { gap: 8, paddingVertical: 2 },
  groups: { flexDirection: "row", backgroundColor: C.card, borderRadius: 12, padding: 3, gap: 3 },
  group: { flex: 1, paddingVertical: 8, borderRadius: 9, alignItems: "center" },
  groupOn: { backgroundColor: "#fff", shadowColor: "#5a4632", shadowOpacity: 0.12, shadowRadius: 3, shadowOffset: { width: 0, height: 1 }, elevation: 1 },
  groupText: { color: C.muted, fontWeight: "600" },
  groupTextOn: { color: C.ink },
  chip: { paddingHorizontal: 14, paddingVertical: 9, borderRadius: 999, backgroundColor: C.card, borderWidth: 1, borderColor: C.line },
  chipOn: { backgroundColor: C.ink, borderColor: C.ink },
  chipText: { color: C.ink, fontWeight: "600" },
  chipTextOn: { color: "#fff" },
  previewWrap: { alignItems: "center", paddingVertical: 8 },
  preview: { width: "70%", maxWidth: 320, maxHeight: 360, backgroundColor: "#fff", borderRadius: 4, shadowColor: "#5a4632", shadowOpacity: 0.25, shadowRadius: 10, shadowOffset: { width: 0, height: 4 }, elevation: 4 },
  clip: { overflow: "hidden", borderRadius: 4 },
  priceBox: { backgroundColor: C.card, borderRadius: 14, padding: 14, gap: 8 },
  line: { flexDirection: "row", justifyContent: "space-between" },
  ack: { flexDirection: "row", alignItems: "center", gap: 10, paddingTop: 4 },
  warn: { color: C.warn, backgroundColor: "#fbe9df", padding: 12, borderRadius: 12, overflow: "hidden" },
  warnText: { color: C.warn, fontSize: 15 },
  test: { color: C.ink, backgroundColor: "#fff3c4", padding: 10, borderRadius: 10, overflow: "hidden", fontWeight: "600" },
  busy: { flexDirection: "row", alignItems: "center", gap: 10, justifyContent: "center", paddingVertical: 14 },
  quiet: { alignSelf: "center", paddingVertical: 10, paddingHorizontal: 18 },
  cancel: { color: C.warn, fontWeight: "600" },
});
