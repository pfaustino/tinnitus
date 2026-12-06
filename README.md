# Notch

Notch matches the pitch of a ringing sound by ear, then plays Windows audio with that range removed. Other apps keep their own players. Music, videos, and games play as usual, and Notch takes the matched band out on the way to your speakers or headphones.

Audio is processed on this PC. Nothing is uploaded.

Notch is a listening tool, not a medical device, hearing test, or treatment. The match is done by ear. If ringing is new, suddenly louder, only in one ear, or comes with hearing loss, dizziness, or pain, talk with an audiologist or physician. Stop if a sound feels uncomfortable, and keep the volume modest.

## Before you start

You need Windows, Node.js, and Python 3. The virtual cable installer that ships with VB-Audio Cable is expected at:

`C:\Program Files\VB\CABLE\VBCABLE_Setup_x64.exe`

Install the app dependencies once:

```powershell
npm install
pip install -r device/requirements.txt
```

Start Notch:

```powershell
npm run dev
```

Open [http://localhost:5173/](http://localhost:5173/). Leave that command running while you listen. If the Device page says the device service is not running, start Notch again with the command above.

## Match the ring

Open **1 · Match the ring**.

1. Put on headphones if you have them.
2. Press **Play test tone**. Keep it just loud enough to compare with the ring.
3. Move the pitch until the tone sits in the same place as the ringing. Drag the band on the ruler, use the pitch slider, or press the left and right arrow keys to move one note at a time.
4. If a higher or lower tone feels closer, use **− octave** or **+ octave**. People often land an octave off.
5. Leave the width at one octave for a first match. Narrow it for a thin tone. Widen it, and switch **Test sound** from **Ring** to **Hiss**, if the sound is a broad band.
6. **Left**, **Both**, and **Right** only place the test tone. The filter itself is applied to both channels.

The page remembers the last pitch. A refresh brings the same note back.

Stop the test tone before you go on. Press **Use this range on the device**.

## Install the playback device

This step needs an administrator. Notch does not install the driver by itself.

1. Open **2 · Device**.
2. Press **Install playback device**.
3. Windows asks for permission. Choose **Yes**.
4. In the VB-Audio installer, click **Install Driver** and wait until it finishes.
5. Come back to the Notch page.

Windows names the new playback device **CABLE Input (VB-Audio Virtual Cable)**. **Start device** stays unavailable until that cable is installed. After a successful install, **Install playback device** disappears.

## Play through your speakers

1. On the Device page, open **Play filtered audio through**.
2. Choose the speakers or headphones you actually hear. Leave Steam and other virtual outputs alone.
3. Leave **Notch on**. The countdown beside the switch starts at 15:00.
4. Press **Start device**.

For a moment, sound may go quiet. That is Windows switching its playback to the cable. The status line should say the device is on, and the dot turns green. Apps play into **CABLE Input**. You hear the filtered result through the speakers you picked.

## Play a song

Leave the Notch page open. You do not load the song into Notch.

1. Open the player you already use, such as Spotify, YouTube, or a music app.
2. Press play there.
3. Listen on the speakers you selected. The shaded band on the Device page is the range being removed, and the spectrum moves while audio is playing.

Turn **Notch off** if you want to hear the full mix for a moment. Turn it back on to filter again. That also starts a new 15-minute countdown. When the timer reaches 0:00, the notch turns itself off. The device can stay running.

Changing the match while the device is on updates the filter. Stop the device before you play the test tone again. While the device is running, that tone is filtered too, so the match is misleading. The Match page warns you when that is the case.

## Stop

Press **Stop device** when you want ordinary playback again. Windows returns to the previous speakers, and new audio is no longer notched.

If sound stays silent, click the speaker icon on the Windows taskbar and choose your real speakers or headphones, such as **Realtek Digital Output**.
