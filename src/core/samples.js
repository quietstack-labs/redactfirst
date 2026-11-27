// Synthetic demo documents. Every name, number and address below is invented
// (card numbers are public test numbers, IBAN is the ISO example format).
export const SAMPLES = {
  ticket: {
    label: "Support ticket",
    text: `Subject: Charged twice and locked out of my account

Hi team,

My name is Maria Lopez and I was charged twice for the Pro plan this morning. The card ending in 4242 shows two payments; the full number on the receipt is 4242 4242 4242 4242. My account number is ACC-55821947 and the login email is maria.lopez@example.com.

On top of that I can't sign in since your password reset email never arrives. I tried from IP 203.0.113.42 at home (1458 Willow Creek Drive, Apt 3B, Portland). Please call me at +1 (503) 555-0182 before 5pm, I need this fixed before Friday because my manager Daniel Okafor is reviewing the expense report.

Thanks,
Maria`,
  },
  medical: {
    label: "Clinic note",
    text: `Referral note - Riverside Family Clinic

Patient: Jonah Whitfield, DOB: 07/14/1961, MRN: 00451288
Phone: (617) 555-0147 | Email: j.whitfield@example.org
Address: 22 Harbor View Road, Unit 5, Salem

Mr. Whitfield reports 3 weeks of exertional chest tightness, worse on stairs, relieved by rest. Hx: type 2 diabetes (metformin 1000 mg BID), hypertension (lisinopril 20 mg). Ex-smoker, 25 pack-years. ECG today: sinus rhythm, no acute ST changes. Requesting cardiology review and stress test. His daughter Elena Whitfield is the emergency contact.

Dr. Priya Raman`,
  },
  invoice: {
    label: "Invoice dispute",
    text: `From: accounts@northwind-traders.example
To: billing@quietdesk.example

Hello,

We received invoice INV-2026-11873 for 14 seats, but our contract with you (signed by Laura Chen) covers 10 seats. Please re-issue the invoice and refund the difference to our account IBAN GB82 WEST 1234 5698 7654 32.

Our finance contact is Tomasz Nowak, tomasz.nowak@northwind-traders.example, +44 20 7946 0958. Our office is at 85 Kingsway Street, London. The API key we used for the usage export was sk-live_9fA2kQ7rT1xZ0bN4mC8vL3pW. Please rotate it on your side as well.

Regards,
Laura Chen
Northwind Traders`,
  },
  hr: {
    label: "HR email",
    text: `Hi Sam,

Following up on the 1:1 with Kevin Brandt (employee ID: EMP-30917). Kevin asked for 4 weeks of unpaid leave starting January 12 to care for his father after surgery. He also mentioned his SSN 512-44-9821 was printed on the old benefits form, which he wants corrected.

He can be reached at kevin.brandt@example.net or 415-555-0199. Could you check the leave policy and draft a reply? I'd like to be supportive but we are short-staffed in Q1.

Thanks,
Ruth`,
  },
};
