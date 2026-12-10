import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ShieldCheck, ArrowRight } from 'lucide-react';
import { preloadManagerRoutes } from '../utils/preloadRoutes';
import { warmAdminAppData } from '../utils/warmAdminApp';

export default function ManagerLogin() {
    const [password, setPassword] = useState('');
    const [error, setError] = useState('');
    const navigate = useNavigate();

    useEffect(() => {
        preloadManagerRoutes();
        void warmAdminAppData('manager');
    }, []);

    const handleLogin = (e: React.FormEvent) => {
        e.preventDefault();
        // Simple env var check
        const correctPassword = import.meta.env.VITE_MANAGER_PASSWORD || 'admin123';

        if (password === correctPassword) {
            sessionStorage.setItem('manager_auth', 'true');
            preloadManagerRoutes();
            void warmAdminAppData('manager');
            navigate('/manager');
        } else {
            setError('Incorrect Password');
        }
    };

    return (
        <div className="flex-center" style={{ minHeight: '100vh', padding: '20px' }}>
            <div className="glass-panel" style={{ padding: '40px', width: '100%', maxWidth: '400px', borderRadius: '24px' }}>
                <div style={{ textAlign: 'center', marginBottom: '30px' }}>
                    <div style={{
                        background: 'rgba(16, 185, 129, 0.2)', // Emerald tint
                        width: '80px',
                        height: '80px',
                        borderRadius: '50%',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        margin: '0 auto 20px auto'
                    }}>
                        <ShieldCheck size={40} color="var(--success)" />
                    </div>
                    <h1 className="text-gradient" style={{ margin: 0, fontSize: '28px' }}>Manager Access</h1>
                    <p style={{ color: 'var(--text-muted)', marginTop: '8px' }}>Restricted Area</p>
                </div>

                <form onSubmit={handleLogin}>
                    <div style={{ marginBottom: '20px' }}>
                        <input
                            className="form-control"
                            type="password"
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                            onFocus={preloadManagerRoutes}
                            placeholder="Enter Password"
                            autoFocus
                            style={{
                                width: '100%',
                                padding: '16px',
                                borderRadius: '12px',
                                fontSize: '18px'
                            }}
                        />
                        {error && <p style={{ color: 'var(--error)', fontSize: '14px', marginTop: '8px', textAlign: 'center' }}>{error}</p>}
                    </div>

                    <button
                        type="submit"
                        className="primary-button"
                        style={{
                            width: '100%',
                            padding: '16px',
                            borderRadius: '12px',
                            fontSize: '16px',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: '8px',
                            background: 'var(--success-fill)'
                        }}
                    >
                        Access Panel <ArrowRight size={18} />
                    </button>

                    <button
                        type="button"
                        onClick={() => navigate('/')}
                        style={{
                            width: '100%',
                            marginTop: '16px',
                            background: 'none',
                            border: 'none',
                            color: 'var(--text-muted)',
                            cursor: 'pointer'
                        }}
                    >
                        Return Home
                    </button>
                </form>
            </div>
        </div>
    );
}
