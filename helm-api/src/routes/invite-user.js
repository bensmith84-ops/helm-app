
// POST /invite-user - port of supabase/functions/invite-user
// Uses Firebase Admin SDK to create users and generate sign-in links.
// Replaces supabase.auth.admin.{listUsers, inviteUserByEmail, deleteUser, updateUserById, resetPasswordForEmail}.
// Note: requires Firebase Admin SDK init (admin) and profiles.firebase_uid mapping.

const crypto = require('crypto');
const APP_URL = process.env.APP_URL || process.env.HELM_APP_URL || 'https://helm.earthbreeze.com';
// Earth Breeze staff sign in with Google; /auth/bind links their Google account to
// the profile with the same email on first sign-in, so an invite only needs the
// profile and membership. Creating a Firebase password user for them would clash
// with that Google sign-in.
const GOOGLE_DOMAIN = /@earthbreeze\.com$/i;
const ORG_DEFAULT = 'a0000000-0000-0000-0000-000000000001';
const DEFAULT_DENY_PERMS = { _default_deny: true };

async function ensureMembership(pool, orgId, userId, role, initialPerms) {
  const { rows: existing } = await pool.query(
    `SELECT id, module_permissions FROM org_memberships
     WHERE org_id = $1 AND user_id = $2 LIMIT 1`,
    [orgId, userId]
  );
  if (existing[0]) {
    const isEmpty = !existing[0].module_permissions || Object.keys(existing[0].module_permissions).length === 0;
    if (isEmpty) {
      await pool.query(
        `UPDATE org_memberships SET role = $1, is_active = true, module_permissions = $2 WHERE id = $3`,
        [role || 'member', JSON.stringify(initialPerms), existing[0].id]
      );
    } else {
      await pool.query(
        `UPDATE org_memberships SET role = $1, is_active = true WHERE id = $2`,
        [role || 'member', existing[0].id]
      );
    }
  } else {
    await pool.query(
      `INSERT INTO org_memberships (org_id, user_id, role, is_active, module_permissions)
       VALUES ($1, $2, $3, true, $4)`,
      [orgId, userId, role || 'member', JSON.stringify(initialPerms)]
    );
  }
}

module.exports = function(app, { pool, admin }) {
  app.post('/invite-user', async (req, res) => {
    try {
      const { email, display_name, role, org_id, resend, action, user_id, module_permissions } = req.body || {};
      const orgId = org_id || ORG_DEFAULT;
      const initialPerms = module_permissions && Object.keys(module_permissions).length > 0
        ? module_permissions : DEFAULT_DENY_PERMS;

      // UPDATE EMAIL
      if (action === 'update_email' && user_id && email) {
        // user_id here is Helm UUID; need firebase_uid to update Firebase auth
        const { rows } = await pool.query(`SELECT firebase_uid FROM profiles WHERE id = $1 LIMIT 1`, [user_id]);
        if (admin && rows[0]?.firebase_uid) {
          try { await admin.auth().updateUser(rows[0].firebase_uid, { email }); }
          catch (e) { return res.status(400).json({ error: e?.message }); }
        }
        await pool.query(`UPDATE profiles SET email = $1 WHERE id = $2`, [email, user_id]);
        return res.json({ success: true, message: 'Email updated' });
      }

      // DELETE
      if (action === 'delete' && user_id) {
        await pool.query(`DELETE FROM org_memberships WHERE user_id = $1`, [user_id]);
        const { rows } = await pool.query(`SELECT firebase_uid FROM profiles WHERE id = $1 LIMIT 1`, [user_id]);
        await pool.query(`DELETE FROM profiles WHERE id = $1`, [user_id]);
        if (admin && rows[0]?.firebase_uid) {
          try { await admin.auth().deleteUser(rows[0].firebase_uid); }
          catch (e) { console.error('[invite-user] Firebase delete:', e?.message); }
        }
        return res.json({ success: true, message: 'User deleted' });
      }

      if (!email) return res.status(400).json({ error: 'Email required' });
      if (!admin && !GOOGLE_DOMAIN.test(email)) return res.status(500).json({ error: 'Firebase Admin SDK not initialized' });

      // Look up existing Firebase user
      let existingFbUser = null;
      if (admin) {
        try {
          existingFbUser = await admin.auth().getUserByEmail(email);
        } catch {} // user-not-found is fine
      }

      // Look up existing profile
      const { rows: profRows } = await pool.query(
        `SELECT id, firebase_uid, org_id FROM profiles WHERE LOWER(email) = LOWER($1)
          ORDER BY (org_id = $2) DESC NULLS LAST LIMIT 1`,
        [email, orgId]
      );
      const existingProfile = profRows[0];

      // Earth Breeze addresses: profile + membership only; they sign in with Google.
      if (GOOGLE_DOMAIN.test(email)) {
        if (resend) return res.json({ success: true, user_id: existingProfile?.id || null, message: `${email} signs in with Google at ${APP_URL}; no link is needed.` });
        // A verified Firebase account for this email can be linked now; an unverified
        // one (e.g. from an earlier failed invite) is left for Google sign-in to replace.
        const linkUid = existingFbUser?.emailVerified && !(existingProfile?.firebase_uid) ? existingFbUser.uid : null;
        const helmId = existingProfile?.id || crypto.randomUUID();
        if (existingProfile) {
          await pool.query(
            `UPDATE profiles SET org_id = COALESCE(org_id, $2), display_name = COALESCE(NULLIF(display_name, ''), $3),
                    firebase_uid = COALESCE(firebase_uid, $4) WHERE id = $1`,
            [helmId, orgId, display_name || email.split('@')[0], linkUid]);
        } else {
          await pool.query(
            `INSERT INTO profiles (id, display_name, email, org_id, firebase_uid) VALUES ($1, $2, $3, $4, $5)`,
            [helmId, display_name || email.split('@')[0], email.trim(), orgId, linkUid]);
        }
        await ensureMembership(pool, orgId, helmId, role, initialPerms);
        return res.json({ success: true, user_id: helmId, existing: !!existingProfile,
          message: existingProfile ? `${email} is already in Helm; their access is updated.` : `Added ${email}. They sign in with Google at ${APP_URL}.` });
      }

      // CASE 1: Firebase user exists + not resending - ensure profile + membership
      if (existingFbUser && !resend) {
        const helmId = existingProfile?.id || crypto.randomUUID();
        await pool.query(
          `INSERT INTO profiles (id, display_name, email, org_id, firebase_uid)
           VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (id) DO UPDATE
           SET display_name = EXCLUDED.display_name, email = EXCLUDED.email,
               org_id = EXCLUDED.org_id, firebase_uid = EXCLUDED.firebase_uid`,
          [helmId, display_name || email.split('@')[0], email, orgId, existingFbUser.uid]
        );
        await ensureMembership(pool, orgId, helmId, role, initialPerms);
        return res.json({ success: true, message: 'User already exists', user_id: helmId, existing: true });
      }

      // CASE 2: Firebase user exists + resend
      if (existingFbUser && resend) {
        if (!existingFbUser.emailVerified) {
          // Re-send verification link
          try {
            const link = await admin.auth().generateEmailVerificationLink(email, { url: APP_URL });
            // (Caller should mail this; we don't have an email sender wired up to Firebase here)
            return res.json({
              success: true, user_id: existingProfile?.id || null,
              message: `Verification link generated for ${email}`,
              resent: true, verification_link: link,
            });
          } catch (e) { return res.status(400).json({ error: e?.message }); }
        }
        try {
          const link = await admin.auth().generatePasswordResetLink(email, { url: APP_URL });
          return res.json({
            success: true, user_id: existingProfile?.id || null,
            message: `Password reset link generated for ${email}`,
            resent: true, reset_link: link,
          });
        } catch (e) { return res.status(400).json({ error: e?.message }); }
      }

      // CASE 3: No Firebase user - create + generate sign-in link
      let newFbUser;
      try {
        newFbUser = await admin.auth().createUser({
          email,
          displayName: display_name || email.split('@')[0],
          emailVerified: false,
        });
      } catch (e) {
        return res.status(400).json({ error: e?.message });
      }

      // Generate sign-in (or verification) link the caller can email out
      let signInLink = null;
      try {
        signInLink = await admin.auth().generateEmailVerificationLink(email, { url: APP_URL });
      } catch {}

      const helmId = existingProfile?.id || crypto.randomUUID();
      await pool.query(
        `INSERT INTO profiles (id, display_name, email, org_id, firebase_uid)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (id) DO UPDATE
         SET display_name = EXCLUDED.display_name, email = EXCLUDED.email,
             org_id = EXCLUDED.org_id, firebase_uid = EXCLUDED.firebase_uid`,
        [helmId, display_name || email.split('@')[0], email, orgId, newFbUser.uid]
      );
      await ensureMembership(pool, orgId, helmId, role, initialPerms);

      res.json({
        success: true, user_id: helmId,
        message: `Invite created for ${email}`,
        verification_link: signInLink,
      });
    } catch (e) {
      console.error('[invite-user] Exception:', e?.message);
      res.status(500).json({ error: e?.message || String(e) });
    }
  });
};
