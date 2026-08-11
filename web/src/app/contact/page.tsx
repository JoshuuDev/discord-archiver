import type { Metadata } from "next";
import { ContactForm } from "@/components/ContactForm";
import { LegalPage } from "@/components/LegalPage";
import { SITE_NAME } from "@/lib/legal";

export const metadata: Metadata = {
  title: `Contact · ${SITE_NAME}`,
  description: "Get in touch with the operators of the Discord Archiver archive.",
};

export default function ContactPage() {
  return (
    <LegalPage title="Contact">
      <div className="space-y-4">
        <p className="leading-relaxed">
          Have a question about the archive, a takedown request, or feedback?
          Send us a message and we&apos;ll get back to you as soon as we can.
        </p>
        <ContactForm />
      </div>
    </LegalPage>
  );
}
