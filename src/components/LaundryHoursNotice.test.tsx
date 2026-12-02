import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';
import LaundryHoursNotice from './LaundryHoursNotice';

beforeEach(() => {
    window.localStorage.clear();
    // jsdom does not yet implement opening and closing a native dialog.
    Object.assign(HTMLDialogElement.prototype, {
        showModal(this: HTMLDialogElement) { this.open = true; },
        close(this: HTMLDialogElement) { this.open = false; },
    });
});

afterEach(() => {
    cleanup();
    Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal');
    Reflect.deleteProperty(HTMLDialogElement.prototype, 'close');
});

it('remembers dismissal for each student independently in the same browser', () => {
    const firstVisit = render(<LaundryHoursNotice residentId="student-1" isRussian={false} />);
    expect(screen.getByRole('dialog', { name: 'Laundry hours update' })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Got it' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    firstVisit.unmount();

    const returnVisit = render(<LaundryHoursNotice residentId="student-1" isRussian={true} />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    returnVisit.unmount();

    render(<LaundryHoursNotice residentId="student-2" isRussian={true} />);
    expect(screen.getByRole('dialog', { name: 'Новые часы работы прачечной' })).toBeVisible();
});
