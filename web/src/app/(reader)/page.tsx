import { UserChrome } from "@/components/UserChrome";

export default function HomePage() {
  return (
    <>
      <header className="h-12 px-4 flex items-center justify-between shadow-md border-b border-black/20 flex-shrink-0">
        <h1 className="font-semibold text-white">Archive</h1>
        <UserChrome />
      </header>
      <main className="flex-1 flex items-center justify-center">
        <div className="text-center max-w-md px-6">
          <h2 className="text-2xl font-bold text-white mb-2">Select a section</h2>
          <p className="text-[var(--discord-muted)]">
            Choose a section from the sidebar to start reading the archived
            messages.
          </p>
        </div>
      </main>
    </>
  );
}
