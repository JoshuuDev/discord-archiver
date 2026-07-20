export default function HomePage() {
  return (
    <main className="flex-1 flex items-center justify-center">
      <div className="text-center max-w-md px-6">
        <h1 className="text-2xl font-bold text-white mb-2">Select a section</h1>
        <p className="text-[var(--discord-muted)]">
          Choose a section from the sidebar to start reading the archived messages.
        </p>
      </div>
    </main>
  );
}
