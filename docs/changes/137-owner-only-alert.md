# Send the new sign-in alert only for the owner in open mode (#137)

With `AUTH_MODE=open` every new user's first sign-in is a new IP and device, so each sign-up published one message to the owner's SNS subscription, with no sign of whose account it was.

| File | Change |
|---|---|
| `backend/src/new-device.ts` | `newDeviceWatcher` takes `isOwner`; the alert is sent only when it says yes. Sign-ins are still remembered for everyone |
| `backend/src/server.ts` | `isOwner` reads `role` from the `user` table |
| `backend/test/new-device.test.ts` | A guest's new device sends nothing; the owner's does |
| `README.md` | The alert section says only owners raise it |
