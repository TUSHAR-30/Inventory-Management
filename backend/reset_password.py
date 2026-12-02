"""Forgot the owner password? Run this on the shop PC:

    python reset_password.py

It removes the owner password and logs out every phone. Then open the app
from the shop's Wi-Fi and choose a new password. Products and orders are kept.
"""
import auth
import db

if __name__ == "__main__":
    if input("Remove the owner password and log out every phone? Type yes: ").strip().lower() != "yes":
        print("Nothing changed.")
    else:
        with db.connect() as conn:
            conn.execute("DELETE FROM settings WHERE key = %s", (auth.PASSWORD_KEY,))
            conn.execute("DELETE FROM sessions")
        print("Done. Open the app from the shop's Wi-Fi and choose a new password.")
    db.close()
