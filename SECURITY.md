# Security

Please report weaknesses privately through "Report a vulnerability" in the Security tab of this repository, not in a public issue. Say what an attacker could do and how to repeat it..

What the program does: passwords as Argon2id, optional two-factor sign-in, session cookies that scripts cannot read, rights checked on the server for every call and client, stored secrets encrypted with AES-256-GCM, locked bookings chained by hash, a log that cannot be changed.

What you must do: run it behind HTTPS, keep the system up to date, and store the backups and the file `secret.key` in different places.
