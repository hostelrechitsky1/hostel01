import type { Booking, Feedback, Student } from '../types';
import { recordBookingChange } from './residentBookingCache';
import { clearResidentCacheByPrefix } from './residentCache';
import {
    resolveBookingMutationErrorCode,
    resolveCancelBookingMutationErrorCode,
    type BookingMutationErrorCode,
    type CancelBookingMutationErrorCode,
} from '../utils/bookingMutations';

export type BookingMutationResult = { success: true; booking: Booking } | {
    success: false;
    error?: string;
    errorCode?: BookingMutationErrorCode;
    httpStatus?: number;
};

export type CancelBookingMutationResult = {
    success: boolean;
    error?: string;
    errorCode?: CancelBookingMutationErrorCode;
    bookingId?: string;
    httpStatus?: number;
};

let firebaseMutationFallbackPromise: Promise<{
    addFeedback: (feedback: Feedback) => Promise<void>;
}> | null = null;

const MUTATION_REQUEST_TIMEOUT_MS = 12000;

class ResidentMutationRequestError extends Error {
    status: number;
    payload: Record<string, unknown> | null;

    constructor(status: number, message: string, payload: Record<string, unknown> | null = null) {
        super(message);
        this.name = 'ResidentMutationRequestError';
        this.status = status;
        this.payload = payload;
    }
}

const normalizeBookingMutationResult = (result: BookingMutationResult): BookingMutationResult => (
    result.success
        ? result
        : {
            ...result,
            errorCode: resolveBookingMutationErrorCode(result.errorCode, result.error),
        }
);

const normalizeCancelBookingMutationResult = (result: CancelBookingMutationResult): CancelBookingMutationResult => (
    result.success
        ? result
        : {
            ...result,
            errorCode: resolveCancelBookingMutationErrorCode(result.errorCode, result.error),
        }
);

const loadFirebaseMutationFallback = () => {
    firebaseMutationFallbackPromise ??= Promise.all([
        import('../firebase'),
        import('firebase/firestore'),
    ]).then(([{ db }, firestore]) => ({
        async addFeedback(feedback: Feedback) {
            await firestore.setDoc(firestore.doc(db, 'feedbacks', feedback.id), feedback);
        },
    }));

    return firebaseMutationFallbackPromise;
};

const postJson = async <T>(url: string, body: unknown) => {
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), MUTATION_REQUEST_TIMEOUT_MS);

    let response: Response;
    try {
        response = await fetch(url, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Accept: 'application/json',
            },
            body: JSON.stringify(body),
            signal: controller.signal,
        });
    } catch (error) {
        if (controller.signal.aborted) {
            throw new ResidentMutationRequestError(408, 'Request timed out. Please try again.');
        }

        throw error;
    } finally {
        window.clearTimeout(timeoutId);
    }

    const payload = await response.json().catch(() => ({}));

    if (!response.ok) {
        const errorMessage = typeof payload?.error === 'string'
            ? payload.error
            : `Request failed with ${response.status}`;
        throw new ResidentMutationRequestError(
            response.status,
            errorMessage,
            payload && typeof payload === 'object' ? payload as Record<string, unknown> : null
        );
    }

    return payload as T;
};

export const residentMutationsService = {
    async createBooking(booking: Booking): Promise<BookingMutationResult> {
        try {
            const result = normalizeBookingMutationResult(
                await postJson<BookingMutationResult>('/.netlify/functions/resident-create-booking', booking)
            );

            if (result.success) {
                const confirmed = result.booking ?? {
                    ...booking,
                    id: `${booking.date}_${booking.machineId}_${booking.startTime.replace(':', '-')}`,
                };
                recordBookingChange('create', confirmed);
                return { ...result, booking: confirmed };
            }

            return result;
        } catch (error) {
            if (error instanceof ResidentMutationRequestError && error.status >= 400 && error.status < 500) {
                return {
                    success: false,
                    error: error.message,
                    errorCode: resolveBookingMutationErrorCode(
                        typeof error.payload?.errorCode === 'string' ? error.payload.errorCode : undefined,
                        error.message
                    ),
                    httpStatus: error.status,
                };
            }

            console.warn('Resident booking could not be confirmed.', error);
            return {
                success: false,
                error: 'Unable to confirm the booking right now. Please refresh and try again.',
                errorCode: 'system_error',
            };
        }
    },

    async cancelBooking(booking: Booking, user: Pick<Student, 'id' | 'roomNumber' | 'pin'>): Promise<CancelBookingMutationResult> {
        try {
            const result = normalizeCancelBookingMutationResult(
                await postJson<CancelBookingMutationResult>('/.netlify/functions/resident-cancel-booking', {
                    bookingId: booking.id,
                    createdAt: booking.createdAt,
                    studentId: user.id,
                    roomNumber: user.roomNumber,
                    pin: user.pin,
                })
            );

            if (result.success) {
                recordBookingChange('cancel', booking);
            }

            return result;
        } catch (error) {
            if (error instanceof ResidentMutationRequestError && error.status >= 400 && error.status < 500) {
                return {
                    success: false,
                    error: error.message,
                    errorCode: resolveCancelBookingMutationErrorCode(
                        typeof error.payload?.errorCode === 'string' ? error.payload.errorCode : undefined,
                        error.message
                    ),
                    httpStatus: error.status,
                };
            }

            console.warn('Resident cancellation could not be confirmed.', error);
            return {
                success: false,
                error: 'Could not confirm the cancellation. Refresh to check your booking.',
                errorCode: 'system_error',
            };
        }
    },

    async addFeedback(feedback: Feedback) {
        try {
            const result = await postJson<{ success: boolean; error?: string }>('/.netlify/functions/resident-add-feedback', feedback);
            if (!result.success) {
                throw new Error(result.error || 'Unable to send feedback');
            }
        } catch (error) {
            console.warn('Resident feedback function failed, falling back to Firebase write.', error);
            const fallback = await loadFirebaseMutationFallback();
            await fallback.addFeedback(feedback);
        }

        clearResidentCacheByPrefix('feedbacks:');
    },
};
