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
  title: `Terms of Service · ${SITE_NAME}`,
  description: "Terms of Service for the Discord Archiver archive and its services.",
};

export default function TermsPage() {
  return (
    <LegalPage title="Terms of Service" updated={LEGAL_EFFECTIVE_DATE}>
      <LegalSection title="1. Agreement to These Terms">
        <LegalP>
          These Terms of Service (&quot;Terms&quot;) govern your access to and
          use of the service operated by {OPERATOR_NAME} at{" "}
          {SITE_DOMAIN} (the &quot;Service&quot;). The Service includes the
          archived-message reader, the Discord application (the
          &quot;bot&quot;), and all related features described in Section 2.
        </LegalP>
        <LegalP>
          By accessing or using the Service, you agree to be bound by these
          Terms. If you do not agree, please do not use the Service.
        </LegalP>
      </LegalSection>

      <LegalSection title="2. The Services">
        <LegalP>
          The Service provides the following features, which together are
          referred to as the &quot;Services&quot;:
        </LegalP>
        <LegalList
          items={[
            <>
              <strong>Archive Reader.</strong> Browsing and searching an
              archived record of Discord messages, including message text,
              attachments, images, videos, embeds, reactions, and related
              media. The reader is publicly accessible without an account.
            </>,
            <>
              <strong>Accounts and roles.</strong> Optional sign-in with your
              Discord account, which grants you access to role-based features
              (such as Editor Mode and administration tools) as assigned by
              the operators.
            </>,
            <>
              <strong>Editor Mode.</strong> Tools for trusted users to
              annotate and present the archive: speaker name and avatar
              overrides, character presets, message content overrides and
              hiding, and character splits. Edits are applied as a display
              layer on top of the original archived messages.
            </>,
            <>
              <strong>Administration tools.</strong> Tools for administrators
              to organize the archive (chapters, sections, table of
              contents) and manage user roles.
            </>,
            <>
              <strong>Extraction.</strong> The process by which the bot
              snapshots Discord channel history into the archive. Extraction
              is initiated and controlled by the operators or authorized
              server administrators.
            </>,
          ]}
        />
      </LegalSection>

      <LegalSection title="3. Eligibility">
        <LegalP>
          You must be at least 13 years old to use the Service, in line with
          Discord&apos;s minimum age. By using the Service you represent that
          you meet this requirement and that your use complies with
          Discord&apos;s Terms of Service and Community Guidelines. Do not use
          the Service where doing so is prohibited by applicable law.
        </LegalP>
      </LegalSection>

      <LegalSection title="4. Accounts and Access">
        <LegalP>
          Signing in uses Discord OAuth with the &quot;identify&quot; scope
          only. The Service does not receive or store your Discord password.
          You are responsible for the activity that occurs through your
          Discord account and for keeping your Discord credentials secure.
        </LegalP>
        <LegalP>
          Access to role-gated features is granted and revoked by the
          operators at their discretion. The operators may suspend or
          terminate your access to any part of the Service at any time and
          without notice, including if you violate these Terms.
        </LegalP>
      </LegalSection>

      <LegalSection title="5. Your Content and Contributions">
        <LegalP>
          Content you create through the Service — such as speaker overrides,
          character presets, uploaded avatar images, and message edits —
          remains yours, and you grant the operators a non-exclusive,
          worldwide, royalty-free license to host, store, display, and
          reproduce that content solely to operate the Service.
        </LegalP>
        <LegalP>
          You represent that you have the rights to any content you submit,
          including any images you upload. You must not submit content that
          is unlawful, infringing, defamatory, or that violates the rights of
          others.
        </LegalP>
      </LegalSection>

      <LegalSection title="6. Archived Content">
        <LegalP>
          The archive is a historical record of Discord messages, captured as
          they appeared at the time of extraction. Underlying rights in the
          archived messages and media remain with their original authors and
          with Discord. The archive is provided for reading and reference; it
          may contain errors, omissions, or outdated information, and the
          operators make no warranty as to its accuracy or completeness.
        </LegalP>
        <LegalP>
          If you believe archived content infringes your copyright, you may
          submit a takedown request via the{" "}
          <Link
            href="/contact"
            className="text-[#00a8fc] underline underline-offset-2 hover:text-[#5cb8ff]"
          >
            contact form
          </Link>, and the operators will
          review it in good faith.
        </LegalP>
      </LegalSection>

      <LegalSection title="7. Third-Party Content">
        <LegalP>
          Archived messages can include images, video, links, and embeds
          created by third parties. That content remains subject to its
          owners&apos; rights, and the operators do not claim ownership of
          it.
        </LegalP>
      </LegalSection>

      <LegalSection title="8. Acceptable Use">
        <LegalP>You agree not to:</LegalP>
        <LegalList
          items={[
            "Use the Service for any unlawful purpose or in violation of applicable law.",
            "Attempt to gain unauthorized access to the Service, its servers, or its data (including attempting to modify or delete archived records).",
            "Interfere with, disrupt, or overload the Service or its underlying infrastructure.",
            "Scrape or bulk-download the archive beyond reasonable personal use.",
            "Impersonate other people, or misrepresent your identity or affiliation.",
            "Upload or submit content that is illegal, infringing, harassing, or harmful.",
            "Bypass or attempt to bypass access controls, role restrictions, or technical measures.",
          ]}
        />
      </LegalSection>

      <LegalSection title="9. Intellectual Property">
        <LegalP>
          The Service, including its software, design, and branding, is
          owned by {OPERATOR_NAME} and protected by applicable intellectual
          property laws. Nothing in these Terms grants you any right to use
          the Service&apos;s name, logo, or branding beyond using the Service
          as intended.
        </LegalP>
      </LegalSection>

      <LegalSection title="10. Privacy">
        <LegalP>
          Your use of the Service is subject to our Privacy Policy, which
          explains what information we collect and how we use it. Please read
          it before using the Service. {OPERATOR_NAME} does not sell, rent,
          or monetize your data or personal information.
        </LegalP>
      </LegalSection>

      <LegalSection title="11. Disclaimer of Warranties">
        <LegalP>
          The Service is provided &quot;as is&quot; and &quot;as
          available&quot;, without warranties of any kind, whether express or
          implied, including implied warranties of merchantability, fitness
          for a particular purpose, and non-infringement. The operators do
          not warrant that the Service will be uninterrupted, error-free, or
          free of harmful components, or that the archived content is
          accurate, complete, or current.
        </LegalP>
      </LegalSection>

      <LegalSection title="12. Limitation of Liability">
        <LegalP>
          To the maximum extent permitted by law, {OPERATOR_NAME} and its
          operators, contributors, and agents shall not be liable for any
          direct, indirect, incidental, special, consequential, exemplary, or
          punitive damages, or any loss of data, revenue, or goodwill,
          arising out of or in connection with your use of, or inability to
          use, the Service.
        </LegalP>
        <LegalP>
          <strong>No liability for damages caused by your actions.</strong>{" "}
          In particular, and without limiting the foregoing, the operators
          shall not be liable for any damage or loss — to you, to other
          users, to third parties, or to the Service itself — that results
          from your own actions or omissions, including: your use or misuse
          of the Service or any of its features; your decisions made in
          reliance on archived content; content you submit or upload; your failure to keep
          credentials secure; or your breach of these Terms.
        </LegalP>
        <LegalP>
          The operators shall not be liable for damages arising from
          third-party content or services, or from interruptions, errors,
          security incidents, or data loss. Because the Service is provided
          free of charge, the operators&apos; total aggregate liability to
          you for any claim will not exceed the amount you paid to use the
          Service (which is zero).
        </LegalP>
      </LegalSection>

      <LegalSection title="13. Indemnification">
        <LegalP>
          You agree to indemnify and hold harmless {OPERATOR_NAME} and its
          operators, contributors, and agents from and against any claims,
          damages, liabilities, and expenses (including reasonable legal
          fees) arising out of or related to your use of the Service, your
          content or contributions, your breach of these Terms, or your
          violation of any law or the rights of any third party.
        </LegalP>
      </LegalSection>

      <LegalSection title="14. Termination">
        <LegalP>
          You may stop using the Service at any time. The operators may
          suspend or terminate your access to the Service, or any part of it,
          at any time for any reason, including if you violate these Terms.
          Sections that by their nature should survive termination — including
          Sections 5, 6, 11, 12, and 13 — will survive.
        </LegalP>
      </LegalSection>

      <LegalSection title="15. Changes to These Terms">
        <LegalP>
          The operators may update these Terms from time to time. The
          &quot;Last updated&quot; date at the top of this page reflects the
          most recent version. Continued use of the Service after changes
          take effect constitutes acceptance of the updated Terms.
        </LegalP>
      </LegalSection>

      <LegalSection title="16. Governing Law">
        <LegalP>
          These Terms are governed by the laws of the place where
          the operators are based, without regard to conflict-of-law principles. You
          agree to resolve any disputes arising under these Terms informally
          with {OPERATOR_NAME} first, via the{" "}
          <Link
            href="/contact"
            className="text-[#00a8fc] underline underline-offset-2 hover:text-[#5cb8ff]"
          >
            contact form
          </Link>.
        </LegalP>
      </LegalSection>

      <LegalSection title="17. Contact">
        <LegalP>
          Questions about these Terms can be sent via the{" "}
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
