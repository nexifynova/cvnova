'use client';

import { useState, useEffect, Suspense } from 'react';
import { Save, Loader2, Upload, Plus, Trash2, ArrowUp, ArrowDown, Image as ImageIcon, Link as LinkIcon, IndianRupee, Package, Phone, Mail, MapPin, Type, Briefcase } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useSearchParams } from 'next/navigation';

function SettingsContent() {
  const searchParams = useSearchParams();
  const activeTab = searchParams.get('tab') || 'branding';

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState<string | null>(null);
  
  const [settings, setSettings] = useState<any>({
    site_name: 'CVNova',
    additional_cv_price: 1.00,
    cvs_per_price: 5, 
    free_cv_limit: 1,
    package_3m_price: 5, package_6m_price: 8, package_1y_price: 12, package_5y_price: 40,
    cvs_3m: 10, cvs_6m: 20, cvs_1y: 50, cvs_5y: 100,
    easy_paisa_enabled: true, easy_paisa_number: '', easy_paisa_name: '',
    skrill_enabled: true, skrill_email: '', skrill_name: '',
    payoneer_enabled: true, payoneer_email: '', payoneer_name: '',
    reactivation_price: 2, trial_months: 2, free_blue_ats_limit: 3,
    usd_to_eur: 0.92, usd_to_gbp: 0.79, usd_to_pkr: 278, usd_to_inr: 83, usd_to_aed: 3.67,
    usd_to_sar: 3.75, usd_to_cad: 1.36, usd_to_aud: 1.52, usd_to_bdt: 118,
    usd_to_ngn: 1550, usd_to_zar: 18.5, usd_to_try: 34, usd_to_myr: 4.7, usd_to_idr: 15800,
    binance_enabled: true, binance_id: '', binance_name: '',
    bank_enabled: false, bank_account_name: '', bank_name: '', bank_branch: '', bank_account_number: '', bank_iban: '',
    contact_email1: 'info@nexifynova.co.uk', contact_email2: 'support@nexifynova.co.uk',
    contact_phone: '+92 (300) 123-4567', contact_location: 'Karachi, Pakistan',
    site_logo_url: '', site_favicon_url: '', hero_images: [], hero_slider_interval: 4000, nav_menu: [],
    show_job_fields_landing: true, show_job_fields_dashboard: true,
    show_jobs_on_dashboard: true, enable_company_chat: true, show_company_portal: true,
    show_listed_companies: true,
    show_company_inbox: true, golden_circle_enabled: true,
    enable_payslip_sharing: true, enable_employee_cv_view: true,
    show_company_payroll: true,
    golden_circle_movement: 100, golden_circle_effect: 'glow',
    job_fields_heading: 'Search Professionals by Field',
    profession_heading: 'Your profession',
  });

  useEffect(() => {
    fetchSettings();
  }, []);

  const fetchSettings = async () => {
    const { data } = await supabase.from('app_settings').select('*').eq('id', 1).single();
    if (data) setSettings({ ...settings, ...data });
    setLoading(false);
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      // Only send real setting fields. `updated_at` is deliberately not sent:
      // the migration never adds it to app_settings, and pushing a missing
      // column is what made "Save Changes" fail with a DB error.
      const payload: any = { ...settings };
      delete payload.id;
      delete payload.created_at;
      delete payload.updated_at;

      // Keep the golden circle controls inside the ranges the DB constraints
      // (and the landing page) expect, so a typo can never fail the whole save.
      const movement = Number(payload.golden_circle_movement);
      payload.golden_circle_movement = Number.isFinite(movement)
        ? Math.min(100, Math.max(0, Math.round(movement)))
        : 100;
      if (!['none', 'glow', 'star', 'pulse'].includes(payload.golden_circle_effect)) {
        payload.golden_circle_effect = 'glow';
      }

      const { error } = await supabase.from('app_settings').update(payload).eq('id', 1);
      if (error) throw error;
      alert('Settings Saved Successfully!');
    } catch (err: any) {
      const message = String(err?.message || err);
      const migrationHint = /column|schema|does not exist/i.test(message)
        ? '\n\nThe new database columns are missing. Open Supabase → SQL Editor, run supabase/cvnova_upgrade.sql and click "Run", then save again.'
        : '';
      alert('Could not save settings: ' + message + migrationHint);
    } finally {
      setSaving(false);
    }
  };

  const handleChange = (e: any) => {
    const { name, value, type, checked } = e.target;
    setSettings({ ...settings, [name]: type === 'checkbox' ? checked : (type === 'number' ? parseFloat(value) || 0 : value) });
  };

  // Golden circle movement: the number input and the range slider share the
  // same 0-100 clamp (an empty field is allowed while typing and saved as 100).
  const handleGoldenMovementChange = (e: any) => {
    const raw = e.target.value;
    if (raw === '') {
      setSettings({ ...settings, golden_circle_movement: '' });
      return;
    }
    const parsed = Number(raw);
    const clamped = Number.isFinite(parsed) ? Math.min(100, Math.max(0, Math.round(parsed))) : 0;
    setSettings({ ...settings, golden_circle_movement: clamped });
  };

  const uploadFile = async (file: File, type: 'logo' | 'favicon' | 'hero') => {
    try {
      setUploading(type);
      const fileExt = file.name.split('.').pop();
      const fileName = `${type}-${Date.now()}.${fileExt}`;
      const { error } = await supabase.storage.from('site-assets').upload(fileName, file, { upsert: true });
      if (error) throw error;
      const { data } = await supabase.storage.from('site-assets').getPublicUrl(fileName);
      return data.publicUrl;
    } catch (error: any) {
      alert("Upload error: " + error.message);
      return null;
    } finally {
      setUploading(null);
    }
  };

  const handleLogoUpload = async (e: any) => {
    if (!e.target.files?.[0]) return;
    const url = await uploadFile(e.target.files[0], 'logo');
    if (url) setSettings({ ...settings, site_logo_url: url });
  };

  const handleFaviconUpload = async (e: any) => {
    if (!e.target.files?.[0]) return;
    const url = await uploadFile(e.target.files[0], 'favicon');
    if (url) setSettings({ ...settings, site_favicon_url: url });
  };

  const handleHeroUpload = async (e: any) => {
    if (!e.target.files?.[0]) return;
    const url = await uploadFile(e.target.files[0], 'hero');
    if (url) setSettings({ ...settings, hero_images: [...(settings.hero_images || []), url] });
  };

  const removeHeroImage = (index: number) => {
    const newImages = [...(settings.hero_images || [])];
    newImages.splice(index, 1);
    setSettings({ ...settings, hero_images: newImages });
  };

  const addMenuItem = () => setSettings({ ...settings, nav_menu: [...(settings.nav_menu || []), { id: Date.now().toString(), label: 'New Link', href: '/', visible: true }] });
  const updateMenuItem = (index: number, key: string, value: any) => {
    const newMenu = [...(settings.nav_menu || [])];
    newMenu[index] = { ...newMenu[index], [key]: value };
    setSettings({ ...settings, nav_menu: newMenu });
  };
  const removeMenuItem = (index: number) => {
    const newMenu = [...(settings.nav_menu || [])];
    newMenu.splice(index, 1);
    setSettings({ ...settings, nav_menu: newMenu });
  };
  const moveMenuItem = (index: number, direction: 'up' | 'down') => {
    if (direction === 'up' && index === 0) return;
    if (direction === 'down' && index === (settings.nav_menu?.length || 0) - 1) return;
    const newMenu = [...(settings.nav_menu || [])];
    const temp = newMenu[index];
    newMenu[index] = newMenu[index + (direction === 'up' ? -1 : 1)];
    newMenu[index + (direction === 'up' ? -1 : 1)] = temp;
    setSettings({ ...settings, nav_menu: newMenu });
  };

  if (loading) return <div className="min-h-screen flex items-center justify-center"><Loader2 className="animate-spin text-blue-600" size={48} /></div>;

  return (
    <div className="min-h-screen bg-gray-50 p-8 font-sans pb-20">
      <div className="max-w-5xl mx-auto">
        
        <div className="flex items-center justify-between mb-8">
          <h1 className="text-3xl font-bold text-gray-900 capitalize">{activeTab} Settings</h1>
          <button onClick={handleSave} disabled={saving} className="flex items-center gap-2 bg-blue-600 text-white px-6 py-2.5 rounded-xl hover:bg-blue-700 font-bold transition shadow-md disabled:opacity-50">
            {saving ? <Loader2 size={18} className="animate-spin" /> : <Save size={18} />} Save Changes
          </button>
        </div>

        {/* BRANDING & HERO TAB */}
        {activeTab === 'branding' && (
          <div className="space-y-6">
            <div className="bg-white p-6 rounded-2xl shadow-sm border border-gray-100">
              <h2 className="text-lg font-bold mb-4 border-b pb-2 flex items-center gap-2"><Type size={20} className="text-blue-600"/> Website Identity</h2>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                
                {/* Website Name */}
                <div className="border p-4 rounded-xl flex flex-col items-center justify-center gap-3">
                  <p className="text-sm font-semibold text-gray-700">Website Name</p>
                  <input 
                    type="text" 
                    name="site_name" 
                    value={settings.site_name || ''} 
                    onChange={handleChange} 
                    placeholder="CVNova" 
                    className="w-full px-4 py-2 rounded-lg border text-center font-bold focus:ring-2 focus:ring-blue-500 outline-none" 
                  />
                </div>

                {/* Logo */}
                <div className="border p-4 rounded-xl flex flex-col items-center justify-center gap-3">
                  <p className="text-sm font-semibold text-gray-700">Website Logo</p>
                  {settings.site_logo_url ? <img src={settings.site_logo_url} alt="Logo" className="h-10 object-contain" /> : <div className="h-10 text-xs text-gray-400">No Logo</div>}
                  <label className="cursor-pointer bg-gray-100 hover:bg-gray-200 text-gray-700 px-4 py-2 rounded-lg text-sm font-semibold transition flex items-center gap-2">
                    {uploading === 'logo' ? <Loader2 size={16} className="animate-spin" /> : <Upload size={16} />} Upload Logo
                    <input type="file" accept="image/*" className="hidden" onChange={handleLogoUpload} />
                  </label>
                </div>

                {/* Favicon */}
                <div className="border p-4 rounded-xl flex flex-col items-center justify-center gap-3">
                  <p className="text-sm font-semibold text-gray-700">Favicon (Tab Icon)</p>
                  {settings.site_favicon_url ? <img src={settings.site_favicon_url} alt="Favicon" className="h-10 object-contain" /> : <div className="h-10 text-xs text-gray-400">No Icon</div>}
                  <label className="cursor-pointer bg-gray-100 hover:bg-gray-200 text-gray-700 px-4 py-2 rounded-lg text-sm font-semibold transition flex items-center gap-2">
                    {uploading === 'favicon' ? <Loader2 size={16} className="animate-spin" /> : <Upload size={16} />} Upload Favicon
                    <input type="file" accept="image/*" className="hidden" onChange={handleFaviconUpload} />
                  </label>
                </div>
              </div>
            </div>

            <div className="bg-white p-6 rounded-2xl shadow-sm border border-gray-100">
              <h2 className="text-lg font-bold mb-4 border-b pb-2 flex items-center gap-2"><ImageIcon size={20} className="text-purple-600"/> Hero Section Slider</h2>
              <div className="mb-4">
                <label className="block text-sm font-semibold text-gray-700 mb-1">Slider Speed (ms)</label>
                <input type="number" name="hero_slider_interval" value={settings.hero_slider_interval} onChange={handleChange} className="w-full max-w-xs px-4 py-2 rounded-lg border" />
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                {(settings.hero_images || []).map((img: string, idx: number) => (
                  <div key={idx} className="relative group rounded-lg overflow-hidden border aspect-video">
                    <img src={img} alt={`Hero ${idx}`} className="w-full h-full object-cover" />
                    <button onClick={() => removeHeroImage(idx)} className="absolute top-2 right-2 bg-red-500 text-white p-1 rounded-md opacity-0 group-hover:opacity-100 transition"><Trash2 size={14} /></button>
                  </div>
                ))}
                <label className="border-2 border-dashed border-gray-300 rounded-lg flex flex-col items-center justify-center aspect-video cursor-pointer hover:bg-gray-50 transition">
                  {uploading === 'hero' ? <Loader2 size={24} className="animate-spin text-blue-600" /> : <Plus size={24} className="text-gray-400" />}
                  <span className="text-xs font-semibold text-gray-500 mt-2">Add Image</span>
                  <input type="file" accept="image/*" className="hidden" onChange={handleHeroUpload} />
                </label>
              </div>
              <div className="mt-5 rounded-xl border border-gray-100 bg-gray-50 p-4">
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <p className="text-sm font-bold text-gray-900">Golden Offer Circle Animation</p>
                    <p className="text-xs text-gray-500">Show the golden &quot;Special Offer&quot; circle over the hero slider. Turn off to hide the circle completely.</p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={!!settings.golden_circle_enabled}
                    onClick={() => setSettings({ ...settings, golden_circle_enabled: !settings.golden_circle_enabled })}
                    className={`relative inline-flex h-7 w-12 flex-shrink-0 items-center rounded-full transition ${settings.golden_circle_enabled ? 'bg-blue-600' : 'bg-gray-300'}`}
                  >
                    <span className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition ${settings.golden_circle_enabled ? 'translate-x-6' : 'translate-x-1'}`} />
                  </button>
                </div>

                <div className={`mt-4 grid grid-cols-1 gap-4 border-t border-gray-200 pt-4 sm:grid-cols-2 ${settings.golden_circle_enabled ? '' : 'opacity-60'}`}>
                  {/* Movement distance */}
                  <div>
                    <label htmlFor="golden_circle_movement" className="block text-xs font-semibold text-gray-600 mb-1">Golden Circle Movement Percentage</label>
                    <div className="flex items-center gap-2">
                      <input
                        id="golden_circle_movement"
                        type="number"
                        min={0}
                        max={100}
                        step={1}
                        name="golden_circle_movement"
                        value={settings.golden_circle_movement ?? 100}
                        onChange={handleGoldenMovementChange}
                        disabled={!settings.golden_circle_enabled}
                        className="w-24 px-3 py-2 rounded-lg border bg-white disabled:bg-gray-100 disabled:text-gray-400"
                      />
                      <span className="text-sm font-bold text-gray-500">%</span>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        step={1}
                        aria-label="Golden Circle Movement Percentage slider"
                        value={Number(settings.golden_circle_movement) || 0}
                        onChange={handleGoldenMovementChange}
                        disabled={!settings.golden_circle_enabled}
                        className="flex-1 accent-blue-600 disabled:opacity-50"
                      />
                    </div>
                    <p className="mt-1 text-xs text-gray-500">0% = the circle stays still on the banner (no sweep, no wink). 100% = the full curved sweep from the top-right corner and back.</p>
                  </div>

                  {/* Sparkle effect */}
                  <div>
                    <label htmlFor="golden_circle_effect" className="block text-xs font-semibold text-gray-600 mb-1">Golden Circle Sparkle Effect</label>
                    <select
                      id="golden_circle_effect"
                      name="golden_circle_effect"
                      value={settings.golden_circle_effect || 'glow'}
                      onChange={handleChange}
                      disabled={!settings.golden_circle_enabled}
                      className="w-full px-3 py-2 rounded-lg border bg-white disabled:bg-gray-100 disabled:text-gray-400"
                    >
                      <option value="none">None (Disabled)</option>
                      <option value="glow">Glow (Current)</option>
                      <option value="star">Star Shine</option>
                      <option value="pulse">Pulse</option>
                    </select>
                    <p className="mt-1 text-xs text-gray-500">None removes every glow/shine animation. Glow keeps today&apos;s soft yellow halo.</p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* NAVBAR MENU TAB */}
        {activeTab === 'menu' && (
          <div className="bg-white p-6 rounded-2xl shadow-sm border border-gray-100">
            <div className="flex justify-between items-center mb-4 border-b pb-2">
              <h2 className="text-lg font-bold flex items-center gap-2"><LinkIcon size={20} className="text-green-600"/> Navbar Menu Links</h2>
              <button onClick={addMenuItem} className="flex items-center gap-1 text-sm font-bold text-blue-600 hover:text-blue-800"><Plus size={16} /> Add Link</button>
            </div>
            <div className="space-y-3">
              {(settings.nav_menu || []).map((menu: any, index: number) => (
                <div key={menu.id || index} className="flex flex-col sm:flex-row items-center gap-2 bg-gray-50 p-2 rounded-lg border">
                  <label className="flex items-center gap-2 shrink-0 px-2"><input type="checkbox" checked={menu.visible} onChange={(e) => updateMenuItem(index, 'visible', e.target.checked)} className="w-4 h-4" /><span className="text-xs text-gray-600">Show</span></label>
                  <input type="text" value={menu.label} onChange={(e) => updateMenuItem(index, 'label', e.target.value)} placeholder="Label" className="flex-1 px-3 py-1.5 rounded border text-sm w-full" />
                  <input type="text" value={menu.href} onChange={(e) => updateMenuItem(index, 'href', e.target.value)} placeholder="URL" className="flex-1 px-3 py-1.5 rounded border text-sm w-full" />
                  <div className="flex gap-1 shrink-0">
                    <button onClick={() => moveMenuItem(index, 'up')} className="p-1.5 bg-white border rounded text-gray-600 hover:bg-gray-100"><ArrowUp size={16} /></button>
                    <button onClick={() => moveMenuItem(index, 'down')} className="p-1.5 bg-white border rounded text-gray-600 hover:bg-gray-100"><ArrowDown size={16} /></button>
                    <button onClick={() => removeMenuItem(index)} className="p-1.5 bg-red-50 text-red-600 border border-red-200 rounded hover:bg-red-100"><Trash2 size={16} /></button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* PRICING TAB */}
        {activeTab === 'pricing' && (
          <div className="space-y-6">
            <div className="bg-white p-6 rounded-2xl shadow-sm border border-gray-100">
              <h2 className="text-lg font-bold mb-4 border-b pb-2 flex items-center gap-2"><IndianRupee size={20} className="text-orange-500"/> Pricing & Packages</h2>
              <div className="mb-6 bg-blue-50 p-4 rounded-xl border border-blue-100">
                <h3 className="text-sm font-bold text-gray-800 mb-2">Additional CVs (For Free Users)</h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div><label className="block text-xs font-semibold text-gray-600 mb-1">Price (USD)</label><input type="number" step="0.01" name="additional_cv_price" value={settings.additional_cv_price} onChange={handleChange} className="w-full px-3 py-2 rounded-lg border" /></div>
                  <div><label className="block text-xs font-semibold text-gray-600 mb-1">How many CVs?</label><input type="number" name="cvs_per_price" value={settings.cvs_per_price} onChange={handleChange} className="w-full px-3 py-2 rounded-lg border" /></div>
                </div>
              </div>
              
              <div>
                <h3 className="text-sm font-bold text-gray-800 mb-2 flex items-center gap-2"><Package size={16}/> Subscription Packages</h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  {/* 3 Months */}
                  <div className="border p-4 rounded-xl">
                    <label className="block text-xs font-semibold text-gray-600 mb-1">3 Months Price ($)</label>
                    <input type="number" step="0.01" name="package_3m_price" value={settings.package_3m_price} onChange={handleChange} className="w-full px-3 py-2 rounded-lg border mb-2" />
                    <label className="block text-xs font-semibold text-gray-600 mb-1">CVs Included</label>
                    <input type="number" name="cvs_3m" value={settings.cvs_3m || 10} onChange={handleChange} className="w-full px-3 py-2 rounded-lg border" />
                  </div>
                  {/* 6 Months */}
                  <div className="border p-4 rounded-xl">
                    <label className="block text-xs font-semibold text-gray-600 mb-1">6 Months Price ($)</label>
                    <input type="number" step="0.01" name="package_6m_price" value={settings.package_6m_price} onChange={handleChange} className="w-full px-3 py-2 rounded-lg border mb-2" />
                    <label className="block text-xs font-semibold text-gray-600 mb-1">CVs Included</label>
                    <input type="number" name="cvs_6m" value={settings.cvs_6m || 20} onChange={handleChange} className="w-full px-3 py-2 rounded-lg border" />
                  </div>
                  {/* 1 Year */}
                  <div className="border p-4 rounded-xl">
                    <label className="block text-xs font-semibold text-gray-600 mb-1">1 Year Price ($)</label>
                    <input type="number" step="0.01" name="package_1y_price" value={settings.package_1y_price} onChange={handleChange} className="w-full px-3 py-2 rounded-lg border mb-2" />
                    <label className="block text-xs font-semibold text-gray-600 mb-1">CVs Included</label>
                    <input type="number" name="cvs_1y" value={settings.cvs_1y || 50} onChange={handleChange} className="w-full px-3 py-2 rounded-lg border" />
                  </div>
                  {/* 5 Years */}
                  <div className="border p-4 rounded-xl">
                    <label className="block text-xs font-semibold text-gray-600 mb-1">5 Years Price ($)</label>
                    <input type="number" step="0.01" name="package_5y_price" value={settings.package_5y_price} onChange={handleChange} className="w-full px-3 py-2 rounded-lg border mb-2" />
                    <label className="block text-xs font-semibold text-gray-600 mb-1">CVs Included</label>
                    <input type="number" name="cvs_5y" value={settings.cvs_5y || 100} onChange={handleChange} className="w-full px-3 py-2 rounded-lg border" />
                  </div>
                </div>
              </div>
            </div>

            {/* Payment Methods Section */}
            <div className="bg-white p-6 rounded-2xl shadow-sm border border-gray-100">
              <h2 className="text-lg font-bold mb-4 border-b pb-2 text-gray-500">Payment Methods & Free Limits</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
                <div><label className="block text-xs font-semibold text-gray-600 mb-1">Free CVs per User</label><input type="number" name="free_cv_limit" value={settings.free_cv_limit} onChange={handleChange} className="w-full px-3 py-2 rounded-lg border" /></div>
                <div><label className="block text-xs font-semibold text-gray-600 mb-1">Free Trial (months)</label><input type="number" name="trial_months" value={settings.trial_months} onChange={handleChange} className="w-full px-3 py-2 rounded-lg border" /></div>
                <div><label className="block text-xs font-semibold text-gray-600 mb-1">Free Blue ATS Uses</label><input type="number" name="free_blue_ats_limit" value={settings.free_blue_ats_limit} onChange={handleChange} className="w-full px-3 py-2 rounded-lg border" /></div>
                <div><label className="block text-xs font-semibold text-gray-600 mb-1">Reactivation Price ($)</label><input type="number" step="0.01" name="reactivation_price" value={settings.reactivation_price} onChange={handleChange} className="w-full px-3 py-2 rounded-lg border" /></div>
              </div>
              <div className="space-y-4">
                {/* EasyPaisa */}
                <div className="p-4 border rounded-xl">
                  <div className="flex items-center gap-2 mb-2"><input type="checkbox" name="easy_paisa_enabled" checked={settings.easy_paisa_enabled} onChange={handleChange} className="w-4 h-4"/><label className="text-sm font-bold">EasyPaisa</label></div>
                  <div className="grid grid-cols-2 gap-2">
                    <input type="text" name="easy_paisa_number" value={settings.easy_paisa_number} onChange={handleChange} placeholder="Account Number" className="px-2 py-1 border rounded text-sm"/>
                    <input type="text" name="easy_paisa_name" value={settings.easy_paisa_name} onChange={handleChange} placeholder="Account Name" className="px-2 py-1 border rounded text-sm"/>
                  </div>
                </div>
                {/* Skrill */}
                <div className="p-4 border rounded-xl">
                  <div className="flex items-center gap-2 mb-2"><input type="checkbox" name="skrill_enabled" checked={settings.skrill_enabled} onChange={handleChange} className="w-4 h-4"/><label className="text-sm font-bold">Skrill</label></div>
                  <div className="grid grid-cols-2 gap-2">
                    <input type="text" name="skrill_email" value={settings.skrill_email || ''} onChange={handleChange} placeholder="Skrill email" className="px-2 py-1 border rounded text-sm"/>
                    <input type="text" name="skrill_name" value={settings.skrill_name || ''} onChange={handleChange} placeholder="Account Name" className="px-2 py-1 border rounded text-sm"/>
                  </div>
                </div>
                {/* Payoneer */}
                <div className="p-4 border rounded-xl">
                  <div className="flex items-center gap-2 mb-2"><input type="checkbox" name="payoneer_enabled" checked={settings.payoneer_enabled} onChange={handleChange} className="w-4 h-4"/><label className="text-sm font-bold">Payoneer</label></div>
                  <div className="grid grid-cols-2 gap-2">
                    <input type="text" name="payoneer_email" value={settings.payoneer_email || ''} onChange={handleChange} placeholder="Payoneer email" className="px-2 py-1 border rounded text-sm"/>
                    <input type="text" name="payoneer_name" value={settings.payoneer_name || ''} onChange={handleChange} placeholder="Account Name" className="px-2 py-1 border rounded text-sm"/>
                  </div>
                </div>
                {/* Binance */}
                <div className="p-4 border rounded-xl">
                  <div className="flex items-center gap-2 mb-2"><input type="checkbox" name="binance_enabled" checked={settings.binance_enabled} onChange={handleChange} className="w-4 h-4"/><label className="text-sm font-bold">Binance</label></div>
                  <div className="grid grid-cols-2 gap-2">
                    <input type="text" name="binance_id" value={settings.binance_id} onChange={handleChange} placeholder="Pay ID" className="px-2 py-1 border rounded text-sm"/>
                    <input type="text" name="binance_name" value={settings.binance_name} onChange={handleChange} placeholder="Account Name" className="px-2 py-1 border rounded text-sm"/>
                  </div>
                </div>
                {/* Bank */}
                <div className="p-4 border rounded-xl">
                  <div className="flex items-center gap-2 mb-2"><input type="checkbox" name="bank_enabled" checked={settings.bank_enabled} onChange={handleChange} className="w-4 h-4"/><label className="text-sm font-bold">Bank Transfer</label></div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input type="text" name="bank_account_name" value={settings.bank_account_name} onChange={handleChange} placeholder="Account Holder Name" className="px-2 py-1 border rounded text-sm"/>
                    <input type="text" name="bank_name" value={settings.bank_name} onChange={handleChange} placeholder="Bank Name" className="px-2 py-1 border rounded text-sm"/>
                    <input type="text" name="bank_branch" value={settings.bank_branch} onChange={handleChange} placeholder="Branch" className="px-2 py-1 border rounded text-sm"/>
                    <input type="text" name="bank_account_number" value={settings.bank_account_number} onChange={handleChange} placeholder="Account Number" className="px-2 py-1 border rounded text-sm"/>
                    <input type="text" name="bank_iban" value={settings.bank_iban} onChange={handleChange} placeholder="IBAN (Optional)" className="px-2 py-1 border rounded text-sm sm:col-span-2"/>
                  </div>
                </div>
              </div>
            </div>

            {/* Local currency rates (display only — settlement stays in USD) */}
            <div className="bg-white p-6 rounded-2xl shadow-sm border border-gray-100">
              <h2 className="text-lg font-bold mb-1 border-b pb-2 text-gray-500">Local Currency Rates</h2>
              <p className="text-[11px] text-gray-500 mb-4">How much 1 USD is worth in each currency. Used only to show an approximate local price next to the USD amount on the checkout page. Settlement is always in USD.</p>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
                {([
                  ['usd_to_eur', 'EUR (€)'],
                  ['usd_to_gbp', 'GBP (£)'],
                  ['usd_to_pkr', 'PKR (₨)'],
                  ['usd_to_inr', 'INR (₹)'],
                  ['usd_to_aed', 'AED'],
                  ['usd_to_sar', 'SAR'],
                  ['usd_to_cad', 'CAD (CA$)'],
                  ['usd_to_aud', 'AUD (A$)'],
                  ['usd_to_bdt', 'BDT (৳)'],
                  ['usd_to_ngn', 'NGN (₦)'],
                  ['usd_to_zar', 'ZAR (R)'],
                  ['usd_to_try', 'TRY (₺)'],
                  ['usd_to_myr', 'MYR (RM)'],
                  ['usd_to_idr', 'IDR (Rp)'],
                ] as [string, string][]).map(([key, label]) => (
                  <div key={key}>
                    <label className="block text-xs font-semibold text-gray-600 mb-1">1 USD = {label}</label>
                    <input type="number" step="0.0001" name={key} value={(settings as any)[key] ?? ''} onChange={handleChange} className="w-full px-3 py-2 rounded-lg border text-sm" />
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* CONTACT TAB */}
        {activeTab === 'contact' && (
          <div className="bg-white p-6 rounded-2xl shadow-sm border border-gray-100">
            <h2 className="text-lg font-bold mb-4 border-b pb-2 flex items-center gap-2"><Phone size={20} className="text-indigo-600"/> Contact Us Details</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1 flex items-center gap-1"><Mail size={14}/> Primary Email</label>
                <input type="text" name="contact_email1" value={settings.contact_email1} onChange={handleChange} className="w-full px-3 py-2 rounded-lg border" />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1 flex items-center gap-1"><Mail size={14}/> Secondary Email</label>
                <input type="text" name="contact_email2" value={settings.contact_email2} onChange={handleChange} className="w-full px-3 py-2 rounded-lg border" />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1 flex items-center gap-1"><Phone size={14}/> Phone / WhatsApp</label>
                <input type="text" name="contact_phone" value={settings.contact_phone} onChange={handleChange} className="w-full px-3 py-2 rounded-lg border" />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1 flex items-center gap-1"><MapPin size={14}/> Location / Address</label>
                <input type="text" name="contact_location" value={settings.contact_location} onChange={handleChange} className="w-full px-3 py-2 rounded-lg border" />
              </div>
            </div>
          </div>
        )}

        {/* JOB FIELDS & JOBS TAB */}
        {activeTab === 'jobfields' && (
          <div className="bg-white p-6 rounded-2xl shadow-sm border border-gray-100">
            <h2 className="text-lg font-bold mb-1 border-b pb-2 flex items-center gap-2"><Briefcase size={20} className="text-indigo-600"/> Job Fields &amp; Jobs Visibility</h2>
            <p className="text-xs text-gray-500 mb-5 mt-2">Control where the &quot;Select your field&quot; dropdown appears and which Phase 2 job features are live. The chat room field filter is always available.</p>
            <div className="mb-5">
              <label className="block text-sm font-semibold text-gray-700 mb-1">Search Professionals Heading</label>
              <input
                type="text"
                name="job_fields_heading"
                value={settings.job_fields_heading || ''}
                onChange={handleChange}
                placeholder="Search Professionals by Field"
                className="w-full max-w-lg px-4 py-2 rounded-lg border"
              />
              <p className="mt-1 text-xs text-gray-500">This heading appears above the field dropdown on the candidate dashboard.</p>
            </div>
            <div className="mb-5">
              <label className="block text-sm font-semibold text-gray-700 mb-1">Profession Dropdown Label</label>
              <input
                type="text"
                name="profession_heading"
                value={settings.profession_heading || ''}
                onChange={handleChange}
                placeholder="Your profession"
                className="w-full max-w-lg px-4 py-2 rounded-lg border"
              />
              <p className="mt-1 text-xs text-gray-500">The small label shown directly above the &quot;Select your profession&quot; dropdown on the candidate dashboard. It is displayed in uppercase.</p>
            </div>
            <div className="space-y-3">
              {[
                { key: 'show_job_fields_landing', title: 'Landing Page Dropdown', desc: 'Show the job-field dropdown in the home page hero.' },
                { key: 'show_job_fields_dashboard', title: 'Dashboard Dropdown', desc: 'Show the job-field dropdown on the user dashboard.' },
                { key: 'show_jobs_on_dashboard', title: 'Jobs on Dashboard', desc: 'Show the latest open roles published by companies on the candidate dashboard.' },
                { key: 'show_listed_companies', title: 'Show Listed Companies', desc: 'Show the "Listed Companies" box (company names + chat IDs) beside the latest jobs on the candidate dashboard.' },
                { key: 'show_company_inbox', title: 'Company Inbox', desc: 'Show the "Company Inbox" (recruiter messages) section on the candidate dashboard.' },
                { key: 'golden_circle_enabled', title: 'Golden Circle Animation', desc: 'Show the golden "Special Offer" circle over the landing page hero banner. Distance (0-100%) and sparkle effect are set on the Branding tab.' },
                { key: 'enable_company_chat', title: 'Company Chat', desc: 'Let companies message matching candidates from their portal and show their company chat ID.' },
                { key: 'show_company_portal', title: 'Recruiter / Company Portal Button', desc: 'Show the "Recruiter? Company portal" button and the "For Companies" link in the site navigation.' },
                { key: 'show_company_payroll', title: 'Payroll Module', desc: 'Show the Payroll section in the company portal so recruiters can create, print and share monthly salary slips.' },
                { key: 'enable_payslip_sharing', title: 'Payslip Sharing (My Payslips)', desc: 'Let recruiters share a salary slip with an employee account, which shows it in "My Payslips" on the candidate dashboard.' },
                { key: 'enable_employee_cv_view', title: 'Employee CV View', desc: 'Let recruiters open the full CV of a registered employee from the company employees list (View CV).' },
              ].map((item) => (
                <div key={item.key} className="flex items-center justify-between gap-4 rounded-xl border border-gray-100 bg-gray-50 p-4">
                  <div>
                    <p className="text-sm font-bold text-gray-900">{item.title}</p>
                    <p className="text-xs text-gray-500">{item.desc}</p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={!!settings[item.key]}
                    onClick={() => setSettings({ ...settings, [item.key]: !settings[item.key] })}
                    className={`relative inline-flex h-7 w-12 flex-shrink-0 items-center rounded-full transition ${settings[item.key] ? 'bg-blue-600' : 'bg-gray-300'}`}
                  >
                    <span className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition ${settings[item.key] ? 'translate-x-6' : 'translate-x-1'}`} />
                  </button>
                </div>
              ))}
            </div>
            <p className="mt-4 text-xs text-gray-400">Click &quot;Save Changes&quot; above to make these switches permanent.</p>
          </div>
        )}

      </div>
    </div>
  );
}

export default function AdminSettings() {
  return (
    <Suspense fallback={<div className="p-10 flex justify-center"><Loader2 className="animate-spin text-blue-600" size={48} /></div>}>
      <SettingsContent />
    </Suspense>
  );
}