import { describe, expect, it } from "vitest";
import { DEFAULT_EMAIL_BRANDING } from "@/features/instance/email-branding";
import { renderEmail } from "./templates";

describe("renderEmail", () => {
  it("renders the verification email with the link in html and text", async () => {
    const email = await renderEmail({
      template: "verify-email",
      props: { name: "Ada", url: "https://cal.example.com/api/auth/verify-email?token=abc" },
    });
    expect(email.subject).toMatch(/verify/i);
    expect(email.html).toContain("https://cal.example.com/api/auth/verify-email?token=abc");
    expect(email.text).toContain("https://cal.example.com/api/auth/verify-email?token=abc");
    expect(email.html).toContain("Ada");
  });

  it("renders the reset-password email and states the expiry", async () => {
    const email = await renderEmail({
      template: "reset-password",
      props: { name: "Ada", url: "https://x.test/reset?token=1" },
    });
    expect(email.subject).toMatch(/reset/i);
    expect(email.text).toMatch(/60 minutes/);
  });

  it("renders the magic-link email and states the expiry", async () => {
    const email = await renderEmail({ template: "magic-link", props: { url: "https://x.test/m?token=1" } });
    expect(email.subject).toMatch(/sign in/i);
    expect(email.text).toMatch(/15 minutes/);
  });

  it("tells invitees how to join: an email link, or the identity provider with OIDC_ONLY (TEAM-002, AUTH-007)", async () => {
    const props = { inviterName: "Ada", teamName: "Sales", role: "member" as const, url: "https://x.test/teams" };
    const byLink = await renderEmail({ template: "team-invitation", props });
    expect(byLink.text).toContain("Email me a sign-in link");
    const bySso = await renderEmail({ template: "team-invitation", props: { ...props, signInWith: "Acme ID" } });
    expect(bySso.text).toContain("Sign in with Acme ID, using this email address");
    expect(bySso.text).not.toContain("Email me a sign-in link");
  });

  it("renders the integration-error email with a reconnect link", async () => {
    const email = await renderEmail({
      template: "integration-error",
      props: { name: "Ada", provider: "Google Calendar", account: "ada@gmail.com", url: "https://x.test/settings/calendars" },
    });
    expect(email.subject).toMatch(/Reconnect Google Calendar/);
    expect(email.text).toContain("ada@gmail.com");
    expect(email.text).toContain("https://x.test/settings/calendars");
  });

  it("escapes user-controlled names", async () => {
    const email = await renderEmail({
      template: "verify-email",
      props: { name: "<script>alert(1)</script>", url: "https://x.test" },
    });
    expect(email.html).not.toContain("<script>alert(1)</script>");
  });

  it("asks the invitee to pick a new time without calling it a cancellation (BKG-010)", async () => {
    const email = await renderEmail({
      template: "reschedule-requested",
      props: {
        audience: "attendee",
        title: "Intro between Ada and Grace",
        start: Date.parse("2030-01-07T10:00:00Z"),
        end: Date.parse("2030-01-07T10:30:00Z"),
        timeZone: "Europe/Istanbul",
        locale: "en",
        hour12: false,
        hostName: "Ada",
        attendeeName: "Grace",
        attendeeEmail: "grace@example.com",
        message: "Something came up",
        rescheduleUrl: "https://x.test/ada/intro?reschedule=u1&token=t1",
        manageUrl: "https://x.test/booking/u1?token=t1",
      },
    });
    expect(email.subject).toBe("Please pick a new time: Intro between Ada and Grace");
    expect(email.text).toContain("Ada asked you to pick a new time".toUpperCase());
    expect(email.text).toContain("stays booked for this time until you pick a new one");
    expect(email.text).toContain("Message from Ada: Something came up");
    expect(email.html).toContain('href="https://x.test/ada/intro?reschedule=u1&amp;token=t1"');
    expect(email.html).toContain("https://x.test/booking/u1?token=t1");
    expect(email.text).toContain("13:00"); // 10:00 UTC in Istanbul
    expect(email.text).not.toMatch(/cancelled/i);
    expect(email.calendar).toBeUndefined();
  });

  describe("instance branding (ADM-011)", () => {
    const acme = {
      ...DEFAULT_EMAIL_BRANDING,
      appName: "Acme Meet",
      logoUrl: "https://cal.acme.test/api/branding/logo?v=abc",
      buttonColor: "#1d4ed8",
      accountFooter: "Acme Inc., 1 Main St",
      bookingFooter: "Acme bookings",
    };

    it("names the instance instead of OpenCalendar and uses its footer, logo and button color", async () => {
      const email = await renderEmail({ template: "magic-link", props: { url: "https://x.test/m?token=1" } }, acme);
      expect(email.html).toContain("Sign in to Acme Meet");
      expect(email.html).not.toContain("OpenCalendar");
      expect(email.text).toContain("Acme Inc., 1 Main St");
      expect(email.html).toContain('src="https://cal.acme.test/api/branding/logo?v=abc"');
      expect(email.html).toContain("background-color:#1d4ed8");
    });

    it("keeps the OpenCalendar footer and no logo by default", async () => {
      const email = await renderEmail({ template: "magic-link", props: { url: "https://x.test/m?token=1" } });
      expect(email.text).toContain("Sent by OpenCalendar.");
      expect(email.html).not.toContain("<img");
    });

    it("names the instance in subjects", async () => {
      const email = await renderEmail(
        {
          template: "team-invitation",
          props: { inviterName: "Ada", teamName: "Sales", role: "member", url: "https://x.test/i" },
        },
        acme,
      );
      expect(email.subject).toBe("Ada invited you to Sales on Acme Meet");
    });
  });
});
