
import WorkspaceShell from "../components/WorkspaceShell";
export default function ProfilePage() {
  return <WorkspaceShell active="/profile">
      {(
    <div className="min-h-screen bg-cream p-8">
      <div className="max-w-4xl mx-auto">
        <h1 className="text-3xl font-bold text-primary">Profile</h1>
        <p className="text-gray-600 mt-2">Your profile settings.</p>
      </div>
    </div>
  )}
    </WorkspaceShell>;
}
