//! How long a message may be (server/msglimits.js). Free accounts get the original size, Plus gets double.
//! Server channel messages are plain text, so characters are counted. DMs and group chats are encrypted, so there the limit is
//! the size of the ciphertext, generous enough for the character limit even in the widest alphabets.

pub const FREE_CHARS: usize = 2000;
pub const PLUS_CHARS: usize = 4000;
pub const FREE_CIPHER: usize = 12000;
pub const PLUS_CIPHER: usize = 24000;

pub fn chars(plus: bool) -> usize {
    if plus {
        PLUS_CHARS
    } else {
        FREE_CHARS
    }
}

pub fn cipher(plus: bool) -> usize {
    if plus {
        PLUS_CIPHER
    } else {
        FREE_CIPHER
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn plus_gets_double() {
        assert_eq!((chars(false), chars(true)), (2000, 4000));
        assert_eq!((cipher(false), cipher(true)), (12000, 24000));
    }
}
