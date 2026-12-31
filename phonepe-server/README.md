# PhonePe test payments for the New Connection form

This branch adds **PhonePe Payment Gateway** (Standard Checkout v2) to the New Connection form,
in the sandbox PhonePe calls **UAT**. No real money moves.

- `v2-phonepe/index.html`: copy of `v2` with a **Pay with PhonePe** button on the
  "Application submitted" screen, and a demo **refund** button (CPC rejected).
- `phonepe-server/server.js`: small server that runs on your computer. It keeps the PhonePe
  secret off the web page, creates the payment, checks whether it was paid, and makes refunds.
  It needs no packages, only Node.js 18 or newer.

`v2` is not changed.

## Why a server is needed

PhonePe signs every request with a **Client Secret**. Anything in a web page can be read by
anyone, so the secret must stay on a server. That is also why this version cannot run on
GitHub Pages alone.

## Set up (about 10 minutes)

1. Sign up for PhonePe Payment Gateway on the **PhonePe Business Dashboard**, switch to
   **Test mode**, and open **Developer Settings**. Copy the **Client ID**, **Client Secret**
   and **Client Version**.
2. In the `phonepe-server` folder, copy `.env.example` to `.env` and fill in those three values.
   `.env` is never uploaded to GitHub.
3. Start the server from the repository folder:

   ```
   node phonepe-server/server.js
   ```

4. Open http://localhost:8787/v2-phonepe/

## Try a payment

1. Click a demo button (for example "Domestic LT1 · 3 kW"), go to Review & Submit and submit.
2. On the "Application submitted" screen click **Pay ... with PhonePe**.
3. PhonePe's sandbox page opens. Choose:
   - **Card**: test credit card 4208 5851 9011 6667, expiry 06/2027, CVV 508, or test debit
     card 4242 4242 4242 4242, CVV 936. On the bank page the OTP is 123456.
   - **Net banking**: pick a bank, then choose Success, Failure or Pending.
   - **UPI**: use PhonePe's test app (Android package `com.phonepe.simulator`) with the
     "Paypage Upi Intent Success" template, or scan the QR with any UPI app and choose the result.
4. After a successful payment the panel shows **New Connection fee paid**.
5. Click **Demo: CPC rejected, refund the fee** to send the money back to the same method.

Test details come from PhonePe's UAT sandbox page; check it if they change:
https://developer.phonepe.com/payment-gateway/uat-testing-go-live/uat-sandbox

## Server API

| Method and path | What it does |
| --- | --- |
| `POST /api/phonepe/pay` | Creates a PhonePe order and returns the PayPage URL |
| `GET /api/phonepe/status/{orderId}` | Asks PhonePe if the order is COMPLETED, FAILED or PENDING |
| `POST /api/phonepe/refund` | Refunds a completed order to the same payment method |
| `GET /api/phonepe/refund-status/{refundId}` | Refund status |
| `GET /api/phonepe/payments` | Payments recorded by this server (`payments.json`) |

## Before real use

- The server should work out the amount from the saved application instead of trusting the page.
- Save payments in the department's database instead of `payments.json`.
- Add PhonePe's webhook so payments are recorded even if the applicant closes the browser.
- Holding the fee until CPC decides needs PhonePe's settlement-hold feature, if available on the
  merchant account. Confirm with PhonePe.
- Switch `PHONEPE_ENV` to `PROD` only with live credentials.
