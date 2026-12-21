-- Revocar sesiones: cada JWT lleva el session_epoch con el que se creó; al cambiar o restablecer la
-- contraseña (o "cerrar sesión en los demás dispositivos") sube y los anteriores dejan de valer.
ALTER TABLE users ADD COLUMN session_epoch INTEGER NOT NULL DEFAULT 0;
-- Caducidad del código de verificación del correo (ms). NULL (códigos anteriores a esto) = caducado.
ALTER TABLE users ADD COLUMN verification_expires INTEGER;
