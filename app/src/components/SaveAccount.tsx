import { useStore } from "../lib/store";
import { Button } from "./ui";

// Shown while this device's automatic account has no email: without one, clearing the browser or changing phones
// loses the videos and credits.
export function SaveAccountReminder({ why }: { why: string }) {
  const { accountSaved, go } = useStore();
  if (accountSaved !== false) return null;
  return (
    <div className="save-account-card" role="note">
      <b>Save your account</b>
      <p>{why} Sign up with your email so you can log in on any phone or computer. It's free.</p>
      <Button variant="primary" full onClick={() => go("account")}>Sign up · free</Button>
    </div>
  );
}
