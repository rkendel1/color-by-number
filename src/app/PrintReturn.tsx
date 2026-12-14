import { ScreenHeader } from "./ScreenHeader";

/**
 * Where the payment page (Stripe Checkout) returns after paying for a print in the phone app (#/print/<order>/paid or
 * /cancelled). Prints are ordered only in the app, so this page just says what happened and hands back to it. It reads
 * nothing and stores nothing: the order's real state is what the app shows when it checks.
 */
export function PrintReturn({ orderId, outcome }: { orderId: string; outcome: "paid" | "cancelled" }) {
  const back = `coloranything://order/${encodeURIComponent(orderId)}`;
  return (
    <main className="screen shared" data-testid="print-return">
      <ScreenHeader title={outcome === "paid" ? "Thank you" : "Payment not finished"} />
      <div className="friends-note" role="status">
        <p>
          {outcome === "paid"
            ? "Your payment went through. Go back to the Color Anything app to follow your order: it shows when your print is made and shipped."
            : "You haven't been charged. Go back to the Color Anything app to finish paying or to choose something else."}
        </p>
        <a className="primary" href={back} data-testid="print-return-app">
          Back to the app
        </a>
      </div>
    </main>
  );
}
