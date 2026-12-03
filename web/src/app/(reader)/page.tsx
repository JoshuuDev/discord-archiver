import { UserChrome } from "@/components/UserChrome";
import { MobileNavToggle } from "@/components/MobileNavToggle";

export default function HomePage() {
  return (
    <>
      <header className="h-12 min-h-12 px-2 sm:px-4 flex items-center gap-1 sm:gap-2 shadow-md border-b border-[var(--discord-line)] flex-shrink-0 safe-pt">
        <MobileNavToggle />
        <h1 className="font-semibold text-heading truncate min-w-0 flex-1">
          Archive
        </h1>
        <UserChrome />
      </header>
      <section
        aria-label="Reader"
        className="flex-1 flex items-center justify-center px-4"
      >
        <div className="text-center max-w-md px-2 sm:px-6">
          <h2 className="text-xl sm:text-2xl font-bold text-heading mb-2">
            Select a section
          </h2>
          <p className="text-[var(--discord-muted)] text-sm sm:text-base">
            <span className="md:hidden">
              Tap the menu button to choose a section and start reading.
            </span>
            <span className="hidden md:inline">
              Choose a section from the sidebar to start reading the archived
              messages.
            </span>
          </p>
        </div>
      </section>
    </>
  );
}
