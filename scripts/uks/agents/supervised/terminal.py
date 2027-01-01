"""Optional confirmations for a personally supervised, unrecorded operator TTY."""

import os
import termios

from wire import require


class Terminal:
    def device(self, url, code):
        with open("/dev/tty", "w") as tty:
            require(tty.isatty())
            print(
                "Sign in personally. Do not share this code.",
                url,
                code,
                sep="\n",
                file=tty,
            )

    def decide(self, message, word):
        with open("/dev/tty", "w") as output, open("/dev/tty", "r") as source:
            require(os.isatty(source.fileno()))
            termios.tcflush(source.fileno(), termios.TCIFLUSH)
            print(
                message,
                f"Type {word} and press Return to confirm.",
                sep="\n",
                file=output,
                flush=True,
            )
            return source.readline(64) == word + "\n"

    def approve_subscription(self, email, plan):
        return self.decide(
            f"Check the selected ChatGPT account {email} ({plan}). "
            "Confirm the hosted run is permitted, included capacity remains, and "
            "usage credits and every paid fallback are disabled.",
            "INCLUDED",
        )

    def confirm(self, stage, job, proof):
        if stage == "CLOSED":
            message = "Verify account closure and included usage independently."
        else:
            require(stage == "RELEASE")
            message = f"Authorize local Git delivery of checked tree {proof.tree}."
        return self.decide(f"{job} {message}", stage)
