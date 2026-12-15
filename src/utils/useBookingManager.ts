import { useCallback, useEffect, useMemo, useState } from 'react';
import {
    browserPopupRedirectResolver,
    browserSessionPersistence,
    getAuth,
    GoogleAuthProvider,
    initializeAuth,
    onIdTokenChanged,
    signInWithPopup,
    signOut,
} from 'firebase/auth';
import { doc, getDocFromServer } from 'firebase/firestore';
import { toast } from 'sonner';
import { db } from '../firebase';
import { app } from '../firebaseApp';

const getManagerAuth = () => {
    try {
        return initializeAuth(app, {
            persistence: browserSessionPersistence,
            popupRedirectResolver: browserPopupRedirectResolver,
        });
    } catch {
        return getAuth(app);
    }
};

export const useBookingManager = () => {
    const auth = useMemo(getManagerAuth, []);
    const [verified, setVerified] = useState(false);
    const [pending, setPending] = useState(false);

    useEffect(() => {
        let request = 0;
        const unsubscribe = onIdTokenChanged(auth, (user) => {
            const current = ++request;
            setVerified(false);
            if (!user?.email || !user.emailVerified) return;
            void getDocFromServer(doc(db, 'bookingManagers', user.email)).then((access) => {
                if (current !== request) return;
                const allowed = access.data()?.role === 'booking-manager';
                setVerified(allowed);
                if (!allowed) toast.error('This Google account does not have booking manager access.');
            }).catch(() => {
                if (current === request) toast.error('Could not verify booking manager access.');
            });
        });
        return () => {
            request += 1;
            unsubscribe();
        };
    }, [auth]);

    const verify = async () => {
        setPending(true);
        try {
            const provider = new GoogleAuthProvider();
            provider.setCustomParameters({ prompt: 'select_account' });
            await signInWithPopup(auth, provider);
        } catch (error) {
            console.error('Booking manager verification failed', error);
            toast.error('Google verification could not be completed. Please try again.');
        } finally {
            setPending(false);
        }
    };

    const getIdentity = useCallback(async () => {
        const user = auth.currentUser;
        if (!verified || !user?.email) return null;
        return { email: user.email, token: await user.getIdToken() };
    }, [auth, verified]);

    return { verified, pending, verify, getIdentity, endVerification: () => signOut(auth) };
};
