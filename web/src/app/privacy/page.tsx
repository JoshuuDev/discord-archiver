import type { Metadata } from "next";
import Link from "next/link";
import {
  LEGAL_EFFECTIVE_DATE,
  OPERATOR_NAME,
  SITE_DOMAIN,
  SITE_NAME,
} from "@/lib/legal";
import {
  LegalList,
  LegalP,
  LegalPage,
  LegalSection,
} from "@/components/LegalPage";

export const metadata: Metadata = {
  title: `Privacy Policy · ${SITE_NAME}`,
  description: "Privacy Policy for the Discord Archiver archive and its services.",
};

export default function PrivacyPage() {
  return (
    <LegalPage title="Privacy Policy" updated={LEGAL_EFFECTIVE_DATE}>
      <LegalSection title="1. Overview">
        <LegalP>
          This Privacy Policy explains what information is collected through
          the service operated by {OPERATOR_NAME} at {SITE_DOMAIN} (the
          &quot;Service&quot;), including the archived-message reader and the
          Discord application (the &quot;bot&quot;). &quot;We&quot; refers to {OPERATOR_NAME}. By using the
          Service, you agree to the practices described in this policy.
        </LegalP>
      </LegalSection>

      <LegalSection title="2. Information We Collect">
        <LegalP>
          <strong>Account information (Discord sign-in).</strong> If you sign
          in with Discord, we receive only what the &quot;identify&quot;
          OAuth scope provides: your Discord user ID, username, display name,
          avatar, and banner. We do not receive or store your Discord
          password. This information is stored in our database along with
          your assigned role, your preferences, and the dates of your first
          and last sign-in.
        </LegalP>
        <LegalP>
          <strong>Archived content.</strong> The Service displays an archive
          of Discord messages and media (text, attachments, images, videos,
          embeds, reactions, avatars, emoji) that the bot captures from
          Discord channels. This content is stored in our database and object
          storage so the archive can be displayed. It may include content
          authored by people other than you.
        </LegalP>
        <LegalP>
          <strong>Content you create.</strong> In Editor Mode and
          administration tools, we store the changes you make: speaker name
          and avatar overrides, character presets, uploaded avatar images,
          message content overrides and hiding decisions, character splits,
          and an audit trail of edit events (including what changed and who
          made the change) so edits can be reviewed and rolled back.
        </LegalP>
        <LegalP>
          <strong>Technical and usage information.</strong> When you use the
          Service we may collect session tokens (cookies), basic server log
          information (such as IP address, browser, and timestamps), and your
          reader preferences, which are stored locally in your browser and
          mirrored to your account when you are signed in. When you are signed
          in, we also record usage activity — which sections you view and how
          far you scroll, search queries, settings changes, and clicks on key
          controls — so the operator can see what has been read and improve
          the archive. These analytics are first-party and self-hosted; we do
          not use third-party advertising or analytics trackers, and IP
          addresses are not stored in identifiable form.
        </LegalP>
        <LegalP>
          <strong>Contact form.</strong> If you use the contact form, we
          receive the name, email address, message type, and message you
          submit. When you are signed in with Discord and request personal
          data or deletion, we also include your Discord identity so the
          request can be acted on. Messages are transmitted to a third-party
          email provider and are not stored on our servers.
        </LegalP>
      </LegalSection>

      <LegalSection title="3. How We Use Information">
        <LegalList
          items={[
            "To operate the Service: display the archive, apply your edits and overrides, and run the bot.",
            "To manage accounts, roles, and access to role-gated features.",
            "To review and roll back edits through the audit trail.",
            "To maintain the security of the Service and investigate misuse or abuse.",
            "To improve and troubleshoot the Service.",
          ]}
        />
      </LegalSection>

      <LegalSection title="4. Sharing and Disclosure">
        <LegalP>
          We do not sell, rent, or monetize your data or personal
          information, and we do not use third-party advertising or
          analytics trackers. We may share information only in the
          following circumstances:
        </LegalP>
        <LegalList
          items={[
            <>
              <strong>With Discord.</strong> Sign-in is performed by Discord
              through OAuth; Discord&apos;s own privacy policy applies to
              your Discord account.
            </>,
            <>
              <strong>Service infrastructure.</strong> The Service runs on
              our own hosting infrastructure (databases, object storage, and
              servers we control).
            </>,
            <>
              <strong>Email provider.</strong> Contact form messages are
              delivered to the operators through a third-party email service
              (Resend).
            </>,
            <>
              <strong>Legal obligations.</strong> We may disclose information
              if required by law, legal process, or a valid government
              request, or to protect the rights, property, or safety of the
              operators, users, or others.
            </>,
            <>
              <strong>With your consent.</strong> We may share information
              where you have given us permission to do so.
            </>,
          ]}
        />
      </LegalSection>

      <LegalSection title="5. Storage and Security">
        <LegalP>
          Information is stored on our own self-hosted infrastructure
          (PostgreSQL database and S3-compatible object storage) on
          servers operated by us. Data is transferred to your browser over
          HTTPS. Access to the systems that hold your information is limited
          to the operators, and secrets (such as Discord credentials) are
          stored in environment configuration rather than in code.
        </LegalP>
        <LegalP>
          We take reasonable measures to protect the information we hold, but
          no method of transmission or storage is completely secure, and we
          cannot guarantee absolute security.
        </LegalP>
      </LegalSection>

      <LegalSection title="6. Data Retention">
        <LegalList
          items={[
            <>
              <strong>The archive</strong> is intended to persist for the
              lifetime of the Service as a historical record and is not
              routinely deleted.
            </>,
            <>
              <strong>Account information</strong> is retained while your
              account exists and for a reasonable period afterwards.
            </>,
            <>
              <strong>Edit events and the audit trail</strong> are retained
              so that edits can be reviewed and rolled back.
            </>,
            <>
              <strong>Temporary caches</strong> (such as search and
              quota data) are retained only as long as needed to operate the
              Service.
            </>,
          ]}
        />
      </LegalSection>

      <LegalSection title="7. Your Rights and Choices">
        <LegalP>
          You may request access to, correction of, or deletion of the
          personal information we hold about you via the{" "}
          <Link
            href="/contact"
            className="text-[#00a8fc] underline underline-offset-2 hover:text-[#5cb8ff]"
          >
            contact form
          </Link>. We will respond to
          reasonable requests in a timely manner.
        </LegalP>
        <LegalP>
          You can stop signing in at any time. Deleting your Discord account
          does not automatically remove information from the Service; please
          contact us to request removal. Note that the archive is a shared
          historical record, and content authored by other people will
          generally remain visible; we will consider requests to remove or
          hide specific content in good faith.
        </LegalP>
        <LegalP>
          You can control cookies and local storage through your browser
          settings. Signing out and clearing site data will remove the local
          copy of your preferences.
        </LegalP>
      </LegalSection>

      <LegalSection title="8. Children&apos;s Privacy">
        <LegalP>
          The Service is not directed at children under 13, in line with
          Discord&apos;s minimum age. We do not knowingly collect personal
          information from children under 13. If you believe a child under 13
          has provided us personal information, please contact us via the{" "}
          <Link
            href="/contact"
            className="text-[#00a8fc] underline underline-offset-2 hover:text-[#5cb8ff]"
          >
            contact form
          </Link> and we will take
          reasonable steps to remove it.
        </LegalP>
      </LegalSection>

      <LegalSection title="9. Third-Party Links and Services">
        <LegalP>
          The Service integrates with Discord (authentication and the
          platforms where the bot runs). Your use of those platforms is governed by
          their own terms and privacy policies, which we encourage you to
          review.
        </LegalP>
      </LegalSection>

      <LegalSection title="10. Changes to This Policy">
        <LegalP>
          We may update this Privacy Policy from time to time. The
          &quot;Last updated&quot; date at the top of this page reflects the
          most recent version. Material changes will be posted here, and
          continued use of the Service after changes take effect constitutes
          acceptance of the updated policy.
        </LegalP>
      </LegalSection>

      <LegalSection title="11. Contact">
        <LegalP>
          Questions or requests about this Privacy Policy can be sent via the{" "}
          <Link
            href="/contact"
            className="text-[#00a8fc] underline underline-offset-2 hover:text-[#5cb8ff]"
          >
            contact form
          </Link>.
        </LegalP>
      </LegalSection>
    </LegalPage>
  );
}
