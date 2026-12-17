// The approved words for each How-to video. The voice and the captions say
// these lines and nothing else: the title, then the steps, in this order.
// Keep them word for word the same as the steps on /watch/<slug>.
"use strict";

module.exports = {
  "drop-work": {
    title: "How to drop work",
    start: "/desk",
    steps: [
      "Open Drop.",
      "Pick the desk that gets this.",
      "Pick what it is, like a task or a list.",
      "Give it a short title.",
      "Say what you need, in your words.",
      "Tap Drop it.",
      "It lands on the Queue as a card. You still tap Yes or Stop."
    ]
  },
  "drop-file": {
    title: "How to drop a file",
    gap: 2800,
    start: "/desk",
    steps: [
      "Open Drop.",
      "Scroll to Photos, documents, or video.",
      "Tap it and pick your files.",
      "You can add up to 8 files.",
      "Tap Drop it.",
      "The files ride on the card."
    ]
  },
  "draft-pack": {
    title: "How to draft a pack",
    start: "/desk",
    steps: [
      "Open Create.",
      "Say or type what you want, in everyday words.",
      "Tap Draft a pack.",
      "Read Your draft pack.",
      "Tap Yes to save it on this desk.",
      "Tap Stop to clear the draft and keep your words."
    ]
  },
  "yes-stop": {
    title: "How to say Yes or Stop",
    gap: 2800,
    start: "/drop",
    steps: [
      "Open Queue.",
      "Tap a card to open it.",
      "Read what it says.",
      "Tap Yes if it looks right.",
      "Tap Stop to cancel it.",
      "Nothing goes out unless you send it yourself."
    ]
  },
  "sign-in": {
    title: "How to sign in to your desk",
    gap: 3000,
    start: "/",
    signedOut: true,
    steps: [
      "Open Sign in.",
      "Type your desk name.",
      "Type your desk code.",
      "Or use your email and password.",
      "Tap sign in.",
      "Your Queue opens."
    ]
  }
};
